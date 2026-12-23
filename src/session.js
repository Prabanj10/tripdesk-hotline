// One phone call. Receives Conversation Relay events (setup, prompt, interrupt, dtmf, close),
// streams the model's reply back as text tokens, runs tools, and ends or hands off the call.
//
// Events are handled one at a time through a promise chain, but a new prompt or an interrupt
// aborts the reply in progress immediately, so the caller never waits for a stale answer.
import { TOOL_DEFS, runTool, safetyNetTicket } from './tools.js';
import { STATIC_PROMPT, callContext, greetingFor } from './prompt.js';

const SILENT_LOG = { info() {}, warn() {}, error() {}, debug() {} };

// Strip characters that text-to-speech would read out or that mean nothing on a call.
export function speakable(token) {
  return String(token).replace(/[*#`~_>|]/g, '').replace(/\n+/g, ' ');
}

export class CallSession {
  constructor({ store, tickets, llm, send, config = {}, log = SILENT_LOG, timers = globalThis, onEvent = () => {} }) {
    this.onEvent = onEvent;
    this.store = store;
    this.tickets = tickets;
    this.llm = llm;
    this.out = send;
    this.log = log;
    this.timers = timers;
    this.config = {
      maxSteps: 6,
      silenceMs: 15000, // reprompt after this much quiet once the agent has finished speaking
      msPerChar: 65, // rough text-to-speech pace, used to time hang-ups and silence checks
      maxEndDelayMs: 9000,
      demoNow: null, // Date: pretend the call happens at this trip-local time (for demos)
      promptCache: true,
      ...config,
    };
    this.startedAt = Date.now();
    this.messages = [];
    this.transcript = [];
    this.queue = Promise.resolve();
    this.controller = null;
    this.identity = null;
    this.ticket = null;
    this.incident = null;
    this.lastAssessment = null;
    this.pendingEnd = null;
    this.ended = false;
    this.silenceTimer = null;
    this.silenceCount = 0;
    this.callerPhone = '';
    this.callerMatch = null;
    this.greeting = '';
  }

  now() {
    if (this.config.demoNow) return new Date(this.config.demoNow.getTime() + (Date.now() - this.startedAt));
    return new Date();
  }

  trip() {
    return this.identity ? this.store.getTrip(this.identity.tripKey) : null;
  }

  send(msg) {
    if (this.ended && msg.type !== 'end') return;
    try {
      this.out(msg);
    } catch (err) {
      this.log.warn({ err: err.message }, 'send failed');
    }
  }

  say(text, last = true) {
    this.send({ type: 'text', token: text, last });
  }

  note(who, text) {
    this.transcript.push({ who, text, at: Date.now() });
    this.emit('say', { who, text });
  }

  emit(type, data) {
    try {
      this.onEvent(type, { callSid: this.callSid, ...data });
    } catch {
      // a broken listener must never break the call
    }
  }

  enqueue(fn) {
    this.queue = this.queue.then(fn).catch((err) => this.log.error({ err: err.message, stack: err.stack }, 'event failed'));
    return this.queue;
  }

  abortReply() {
    if (this.controller) this.controller.abort();
  }

  // ---- Conversation Relay events ----

  onSetup(msg) {
    this.callSid = msg.callSid;
    this.callerPhone = (msg.direction === 'outbound-api' || msg.direction === 'outbound' ? msg.to : msg.from) || '';
    this.callerMatch = this.callerPhone ? this.store.findByPhone(this.callerPhone) : null;
    this.greeting = greetingFor(this.callerMatch);
    this.log.info({ callSid: this.callSid, knownCaller: !!this.callerMatch }, 'call setup');
    this.say(this.greeting);
    this.note('agent', this.greeting);
    this.afterSpeech(this.greeting);
    return this.queue;
  }

  onPrompt(text, last = true) {
    if (!last || !String(text || '').trim()) return this.queue;
    this.clearSilence();
    this.silenceCount = 0;
    this.abortReply();
    this.note('caller', text);
    return this.enqueue(async () => {
      if (this.ended || this.pendingEnd) return;
      this.pushUser(text);
      await this.runTurn();
    });
  }

  onInterrupt(utteranceUntilInterrupt) {
    this.clearSilence();
    this.abortReply();
    return this.enqueue(async () => {
      this.truncateAfter(utteranceUntilInterrupt || '');
    });
  }

  onDtmf(digit) {
    this.clearSilence();
    this.note('caller', `[pressed ${digit}]`);
    if (digit !== '0') return this.queue;
    this.abortReply();
    return this.enqueue(async () => {
      if (this.ended || this.pendingEnd) return;
      const line = "Connecting you to the duty agent now. They'll have everything we've talked about.";
      this.say(line);
      this.note('agent', line);
      await runTool('transfer_to_human', { reason: 'caller pressed 0' }, this);
      this.afterSpeech(line);
    });
  }

  async onClose() {
    this.clearSilence();
    this.abortReply();
    const wasEnded = this.ended;
    this.ended = true;
    await this.queue;
    try {
      await safetyNetTicket(this, wasEnded ? 'call ended' : 'caller hung up');
    } catch (err) {
      this.log.error({ err: err.message }, 'safety-net ticket failed');
    }
  }

  // ---- model loop ----

  system() {
    const blocks = [{ type: 'text', text: STATIC_PROMPT }, { type: 'text', text: callContext({ now: this.now(), callerPhone: this.callerPhone, callerMatch: this.callerMatch, greeting: this.greeting }) }];
    if (this.config.promptCache) blocks[0].cache_control = { type: 'ephemeral' };
    return blocks;
  }

  pushUser(text) {
    const last = this.messages.at(-1);
    if (last?.role === 'user') {
      if (typeof last.content === 'string') last.content = [{ type: 'text', text: last.content }];
      last.content.push({ type: 'text', text });
    } else {
      this.messages.push({ role: 'user', content: text });
    }
  }

  async runTurn() {
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    let spoken = '';
    try {
      for (let step = 0; step < this.config.maxSteps; step++) {
        const res = await this.llm.stream({
          system: this.system(),
          messages: this.messages,
          tools: TOOL_DEFS,
          signal,
          onText: (delta) => {
            if (signal.aborted) return;
            const clean = speakable(delta);
            if (!clean) return;
            spoken += clean;
            this.say(clean, false);
          },
        });
        const content = (res.content || []).filter((b) => !(b.type === 'text' && !b.text));
        if (content.length) this.messages.push({ role: 'assistant', content });
        if (res.stopReason === 'aborted' || signal.aborted) {
          // A tool_use without results would break the next request; drop it.
          this.dropDanglingToolUse();
          break;
        }
        const uses = content.filter((b) => b.type === 'tool_use');
        if (res.stopReason !== 'tool_use' || !uses.length) break;

        const results = [];
        for (const use of uses) {
          this.log.info({ tool: use.name, input: use.input }, 'tool call');
          this.emit('tool', { name: use.name, input: use.input });
          let out;
          try {
            out = await runTool(use.name, use.input, this);
          } catch (err) {
            this.log.error({ tool: use.name, err: err.message }, 'tool failed');
            out = { ok: false, error: 'tool_failed' };
          }
          this.emit('tool_result', { name: use.name, ok: out?.ok !== false, result: out });
          results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(out) });
        }
        this.messages.push({ role: 'user', content: results });
        if (signal.aborted || this.pendingEnd) break;
      }
    } catch (err) {
      if (signal.aborted) {
        this.dropDanglingToolUse();
      } else {
        this.log.error({ err: err.message }, 'model call failed');
        const sorry = "Sorry, I'm having trouble on my side. I'm passing you to our duty agent now.";
        this.say(sorry, false);
        spoken += sorry;
        if (!this.pendingEnd) await runTool('transfer_to_human', { reason: 'agent error' }, this);
      }
    } finally {
      if (this.controller === controller) this.controller = null;
    }
    if (signal.aborted) {
      if (spoken.trim()) this.note('agent', `${spoken.trim()} [interrupted]`);
      return;
    }
    if (this.pendingEnd && !spoken.trim()) {
      const line = this.pendingEnd.kind === 'transfer' ? 'Connecting you to the duty agent now.' : 'Take care. Goodbye.';
      this.say(line, false);
      spoken = line;
    }
    this.say('', true);
    if (spoken.trim()) this.note('agent', spoken.trim());
    this.afterSpeech(spoken);
  }

  dropDanglingToolUse() {
    const last = this.messages.at(-1);
    if (last?.role !== 'assistant' || !Array.isArray(last.content)) return;
    last.content = last.content.filter((b) => b.type !== 'tool_use');
    if (!last.content.length) this.messages.pop();
  }

  // The caller cut in: keep only what they actually heard in the history.
  truncateAfter(heard) {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role !== 'assistant') continue;
      const blocks = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }];
      const block = [...blocks].reverse().find((b) => b.type === 'text');
      if (!block) return;
      const at = heard ? block.text.indexOf(heard) : -1;
      block.text = at >= 0 ? block.text.slice(0, at + heard.length) : heard || block.text;
      if (!block.text) m.content = blocks.filter((b) => b !== block);
      else m.content = blocks;
      if (Array.isArray(m.content) && !m.content.length) this.messages.splice(i, 1);
      return;
    }
  }

  // ---- ending, silence ----

  requestEnd(end) {
    if (!this.pendingEnd) this.pendingEnd = end;
  }

  speechMs(text) {
    return Math.min(this.config.maxEndDelayMs, Math.max(1200, String(text || '').length * this.config.msPerChar));
  }

  afterSpeech(spoken) {
    if (this.ended) return;
    if (this.pendingEnd) {
      const end = this.pendingEnd;
      this.endTimer = this.timers.setTimeout(() => this.finish(end), this.speechMs(spoken));
      return;
    }
    if (this.config.silenceMs > 0) {
      this.silenceTimer = this.timers.setTimeout(() => this.onSilence(), this.config.silenceMs + this.speechMs(spoken));
    }
  }

  clearSilence() {
    if (this.silenceTimer) this.timers.clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  onSilence() {
    this.silenceTimer = null;
    return this.enqueue(async () => {
      if (this.ended || this.pendingEnd || this.controller) return;
      this.silenceCount++;
      if (this.silenceCount === 1) {
        const line = "Are you still there? Take your time, I'm here.";
        this.say(line);
        this.note('agent', line);
        this.afterSpeech(line);
        return;
      }
      const line = "I haven't heard anything for a while, so I'll end the call. Everything you've told me goes to our duty agent. Call back any time.";
      this.say(line);
      this.note('agent', line);
      try {
        await safetyNetTicket(this, 'silence timeout');
      } catch (err) {
        this.log.error({ err: err.message }, 'silence ticket failed');
      }
      this.requestEnd({ kind: 'hangup', reason: 'silence' });
      this.afterSpeech(line);
    });
  }

  finish(end) {
    if (this.ended) return;
    this.ended = true;
    this.clearSilence();
    const handoff = {
      reason: end.kind,
      detail: end.reason || '',
      ticketKey: this.ticket?.key || end.ticketKey || null,
      urgency: this.ticket?.urgency || null,
      traveller: this.identity?.traveller || null,
      tripKey: this.identity?.tripKey || null,
    };
    this.log.info(handoff, 'ending call');
    this.emit('end', handoff);
    this.send({ type: 'end', handoffData: JSON.stringify(handoff) });
  }
}
