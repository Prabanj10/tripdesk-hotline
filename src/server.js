// TripDesk Hotline server.
//   POST /twiml     Twilio "A call comes in" webhook -> <Connect><ConversationRelay>
//   GET  /ws        Conversation Relay WebSocket (one CallSession per call)
//   POST /handoff   <Connect action> callback: transfer to a human or hang up
//   GET  /live      optional real-time transcript view for demos (needs LIVE_VIEW_TOKEN)
//   GET  /health
// Built on the structure of Twilio's Conversation Relay + Anthropic starter (MIT):
// https://github.com/pkamp3/cr-anthropic-demo
import 'dotenv/config';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import websocket from '@fastify/websocket';
import { loadConfig } from './config.js';
import { TripStore } from './store.js';
import { ticketsFromEnv, spokenKey } from './tickets.js';
import { AnthropicLLM } from './llm.js';
import { CallSession } from './session.js';
import { isValidSignature } from './twilio-signature.js';
import { liveViewHtml, homeHtml } from './pages.js';

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function conversationRelayTwiml({ wsUrl, actionUrl, voice, hints }) {
  const attrs = {
    url: wsUrl,
    language: voice.language,
    ttsProvider: voice.ttsProvider,
    voice: voice.voice,
    transcriptionProvider: voice.transcriptionProvider,
    interruptible: 'any',
    dtmfDetection: 'true',
    hints,
  };
  const attrText = Object.entries(attrs)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}="${xml(v)}"`)
    .join(' ');
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect action="${xml(actionUrl)}"><ConversationRelay ${attrText} /></Connect></Response>`;
}

export function handoffTwiml(handoffDataRaw, { humanAgentNumber }) {
  let data = null;
  try {
    data = handoffDataRaw ? JSON.parse(handoffDataRaw) : null;
  } catch {
    data = null;
  }
  const say = (t) => `<Say>${xml(t)}</Say>`;
  let body;
  if (!data) {
    body = say('Sorry, we lost the connection. Please call again, or wait for our duty agent to call you back.') + '<Hangup/>';
  } else if (data.reason === 'transfer') {
    const ticket = data.ticketKey ? ` Your ticket is ${spokenKey(data.ticketKey)}.` : '';
    body = humanAgentNumber
      ? `<Dial timeout="25">${xml(humanAgentNumber)}</Dial>` + say(`The duty agent could not pick up right now.${ticket} They have your case and will call you back shortly. Goodbye.`) + '<Hangup/>'
      : say(`Our duty agent has your case and will call you back on this number shortly.${ticket} Goodbye.`) + '<Hangup/>';
  } else {
    body = '<Hangup/>';
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

export function buildServer({ config, store, tickets, llm, logger = true }) {
  const app = Fastify({ logger, trustProxy: true });
  const bus = new EventEmitter();
  bus.setMaxListeners(50);
  let activeCalls = 0;

  app.register(formbody);
  app.register(websocket);

  const baseUrl = (req) => config.publicUrl || `${req.protocol}://${req.headers.host}`;
  const signed = (req, url, params) =>
    !config.twilio.authToken || isValidSignature(config.twilio.authToken, req.headers['x-twilio-signature'], url, params);
  const hints = ['TripDesk', ...store.trips.flatMap((t) => [t.key, ...t.bookings.map((b) => b.ref).filter(Boolean)])].slice(0, 40).join(',');

  app.get('/', async (req, reply) => reply.type('text/html').send(homeHtml({ displayPhone: config.displayPhone })));
  app.get('/health', async () => ({ ok: true, activeCalls, tickets: tickets.kind, model: config.anthropic.model }));

  app.route({
    method: ['GET', 'POST'],
    url: '/twiml',
    handler: async (req, reply) => {
      const base = baseUrl(req);
      if (!signed(req, base + req.url, req.method === 'POST' ? req.body || {} : {})) {
        req.log.warn('rejected /twiml: bad Twilio signature');
        return reply.code(403).send('Forbidden');
      }
      if (activeCalls >= config.maxConcurrentCalls) {
        return reply
          .type('text/xml')
          .send('<?xml version="1.0" encoding="UTF-8"?><Response><Say>All our lines are busy. Please call again in a few minutes.</Say><Hangup/></Response>');
      }
      const wsUrl = base.replace(/^http/, 'ws') + '/ws';
      return reply.type('text/xml').send(conversationRelayTwiml({ wsUrl, actionUrl: base + '/handoff', voice: config.voice, hints }));
    },
  });

  app.post('/handoff', async (req, reply) => {
    if (!signed(req, baseUrl(req) + req.url, req.body || {})) return reply.code(403).send('Forbidden');
    const body = req.body || {};
    req.log.info({ callSid: body.CallSid, handoff: body.HandoffData, error: body.ErrorCode }, 'handoff');
    return reply.type('text/xml').send(handoffTwiml(body.HandoffData, { humanAgentNumber: config.humanAgentNumber }));
  });

  app.register(async (scope) => {
    scope.get(
      '/ws',
      {
        websocket: true,
        preValidation: async (req, reply) => {
          const url = baseUrl(req).replace(/^http/, 'ws') + req.url;
          if (!signed(req, url, {})) {
            req.log.warn('rejected /ws: bad Twilio signature');
            return reply.code(403).send('Forbidden');
          }
        },
      },
      (socket, req) => {
        activeCalls++;
        const send = (msg) => {
          if (socket.readyState === 1) socket.send(JSON.stringify(msg));
        };
        const session = new CallSession({
          store,
          tickets,
          llm,
          send,
          log: req.log,
          config: { silenceMs: config.silenceMs, demoNow: config.demoNow },
          onEvent: (type, data) => bus.emit('event', { type, at: Date.now(), ...data }),
        });
        const limit = setTimeout(() => {
          session.say("We've reached the time limit for this call. Your case is with our duty agent. Goodbye.");
          session.requestEnd({ kind: 'hangup', reason: 'time limit' });
          session.afterSpeech('x'.repeat(90));
        }, config.maxCallMinutes * 60000);

        socket.on('message', (raw) => {
          let msg;
          try {
            msg = JSON.parse(raw.toString());
          } catch {
            return;
          }
          switch (msg.type) {
            case 'setup':
              session.onSetup(msg);
              bus.emit('event', { type: 'start', at: Date.now(), callSid: msg.callSid, knownCaller: !!session.callerMatch });
              break;
            case 'prompt':
              session.onPrompt(msg.voicePrompt, msg.last !== false);
              break;
            case 'interrupt':
              session.onInterrupt(msg.utteranceUntilInterrupt);
              bus.emit('event', { type: 'interrupt', at: Date.now(), callSid: session.callSid, heard: msg.utteranceUntilInterrupt });
              break;
            case 'dtmf':
              session.onDtmf(msg.digit);
              break;
            case 'error':
              req.log.error({ description: msg.description }, 'conversation relay error');
              break;
            default:
              break;
          }
        });
        socket.on('close', async () => {
          clearTimeout(limit);
          activeCalls--;
          await session.onClose();
          bus.emit('event', { type: 'closed', at: Date.now(), callSid: session.callSid, ticket: session.ticket?.key || null });
        });
      },
    );
  });

  // Real-time view of calls for the demo video: transcript, tool calls and the ticket as they happen.
  app.get('/live', async (req, reply) => {
    if (!config.liveViewToken || req.query.token !== config.liveViewToken) return reply.code(404).send('Not found');
    return reply.type('text/html').send(liveViewHtml(config.liveViewToken));
  });
  app.get('/live/events', (req, reply) => {
    if (!config.liveViewToken || req.query.token !== config.liveViewToken) return reply.code(404).send('Not found');
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    reply.raw.write(': connected\n\n');
    const onEvent = (e) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 20000);
    bus.on('event', onEvent);
    req.raw.on('close', () => {
      clearInterval(ping);
      bus.off('event', onEvent);
    });
  });

  app.decorate('bus', bus);
  return app;
}

export async function start() {
  const config = loadConfig();
  const store = TripStore.fromFile(config.tripsFile, { demoCallerPhone: config.demoCallerPhone });
  const tickets = ticketsFromEnv(process.env, { localDir: config.ticketsDir });
  if (!config.anthropic.apiKey && !config.anthropic.baseURL) {
    console.warn('ANTHROPIC_API_KEY is not set: calls will connect but the agent cannot answer. See .env.example.');
  }
  const llm = new AnthropicLLM(config.anthropic);
  const app = buildServer({ config, store, tickets, llm });
  await app.listen({ port: config.port, host: '0.0.0.0' });
  app.log.info(
    `TripDesk Hotline on port ${config.port}. Webhook: ${config.publicUrl || 'https://<your-public-host>'}/twiml. Tickets: ${tickets.kind}. Model: ${config.anthropic.model}.`,
  );
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
