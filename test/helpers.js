// Test helpers: a scripted fake LLM, fake timers and an in-memory ticket system.
import { fileURLToPath } from 'node:url';
import { TripStore } from '../src/store.js';
import { parseDate } from '../src/booking.js';

export const TRIPS_FILE = fileURLToPath(new URL('../data/trips.json', import.meta.url));
export const DEMO_NOW = parseDate('2027-01-08 02:00');
export const PRIYA_PHONE = '+91 98450 00000';

export const makeStore = () => TripStore.fromFile(TRIPS_FILE, { demoCallerPhone: PRIYA_PHONE });

let toolId = 0;
// A step is { text?: string, tools?: [{ name, input }] } or a function (messages) => step.
export class FakeLLM {
  constructor(steps, { chunkDelayMs = 0 } = {}) {
    this.steps = [...steps];
    this.calls = [];
    this.chunkDelayMs = chunkDelayMs;
  }

  async stream({ system, messages, tools, signal, onText }) {
    this.calls.push({ system, messages: structuredClone(messages), tools });
    let step = this.steps.shift();
    if (!step) step = { text: 'Is there anything else?' };
    if (typeof step === 'function') step = step(messages);
    if (step.error) throw new Error(step.error);
    const content = [];
    let spoken = '';
    if (step.text) {
      for (const word of step.text.split(/(?<= )/)) {
        if (signal?.aborted) return { content: spoken ? [{ type: 'text', text: spoken }] : [], stopReason: 'aborted' };
        if (this.chunkDelayMs) await new Promise((r) => setTimeout(r, this.chunkDelayMs));
        if (signal?.aborted) return { content: spoken ? [{ type: 'text', text: spoken }] : [], stopReason: 'aborted' };
        spoken += word;
        onText(word);
      }
      content.push({ type: 'text', text: step.text });
    }
    for (const t of step.tools || []) content.push({ type: 'tool_use', id: `toolu_${++toolId}`, name: t.name, input: t.input || {} });
    return { content, stopReason: step.tools?.length ? 'tool_use' : 'end_turn' };
  }
}

export class FakeTimers {
  constructor() {
    this.pending = new Map();
    this.next = 1;
  }
  setTimeout(fn, ms) {
    const id = this.next++;
    this.pending.set(id, { fn, ms });
    return id;
  }
  clearTimeout(id) {
    this.pending.delete(id);
  }
  // Runs every timer that is due now (not ones they schedule).
  async flush() {
    const due = [...this.pending.entries()];
    this.pending.clear();
    for (const [, t] of due) await t.fn();
  }
}

export class MemoryTickets {
  constructor() {
    this.created = [];
    this.comments = [];
    this.kind = 'memory';
  }
  async create(ticket) {
    const key = `TD-${this.created.length + 1}`;
    this.created.push({ key, ...ticket });
    return { key, url: `https://example.atlassian.net/browse/${key}` };
  }
  async comment(key, body) {
    this.comments.push({ key, body });
  }
}

// Tool results in the order they happened, from the session's message history.
export const toolResults = (session) =>
  session.messages
    .filter((m) => m.role === 'user' && Array.isArray(m.content))
    .flatMap((m) => m.content.filter((b) => b.type === 'tool_result').map((b) => JSON.parse(b.content)));
