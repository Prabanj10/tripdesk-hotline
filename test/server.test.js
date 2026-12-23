// End to end over HTTP and a real WebSocket, the way Twilio talks to the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import twilio from 'twilio';
import { buildServer, handoffTwiml } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { FakeLLM, MemoryTickets, makeStore, PRIYA_PHONE } from './helpers.js';

const TOKEN = 'test_auth_token';
let app;
let base;
let llm;
let tickets;
let config;

before(async () => {
  config = loadConfig({ DEMO_NOW: '2027-01-08 02:00', LIVE_VIEW_TOKEN: 'livetoken', SILENCE_MS: '0', HUMAN_AGENT_NUMBER: '+15005550006' });
  llm = new FakeLLM([
    { text: 'One moment. ', tools: [{ name: 'find_booking', input: { use_caller_id: true } }] },
    { text: 'Thanks Priya. What happened?' },
  ]);
  tickets = new MemoryTickets();
  app = buildServer({ config, store: makeStore(), tickets, llm, logger: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(() => app.close());

test('/twiml connects the call to Conversation Relay on this host', async () => {
  const res = await fetch(`${base}/twiml`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'CallSid=CA1&From=%2B15550001111' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/xml/);
  const body = await res.text();
  const host = base.replace('http://', '');
  assert.match(body, new RegExp(`<Connect action="http://${host}/handoff"><ConversationRelay url="ws://${host}/ws"`));
  assert.match(body, /interruptible="any" dtmfDetection="true"/);
  assert.match(body, /hints="TripDesk,TRIP-1,EK 567,MBS-88213/);
  assert.match(body, /language="en-US"/);
  assert.doesNotMatch(body, /ttsProvider/, 'empty settings are left out');
});

test('a call over the WebSocket: greeting, streamed reply, tool call, last token', async () => {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  const got = [];
  ws.on('message', (raw) => got.push(JSON.parse(raw.toString())));
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-e2e', from: PRIYA_PHONE, to: '+15005550006', direction: 'inbound', customParameters: {} }));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: "Yes, it's Priya.", lang: 'en-US', last: true }));
  const deadline = Date.now() + 3000;
  while (got.filter((m) => m.last).length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  ws.close();
  assert.equal(got[0].token, 'TripDesk Hotline, this is Tara. Am I speaking with Priya?');
  assert.equal(got.filter((m) => m.type === 'text').map((m) => m.token).join(''), 'TripDesk Hotline, this is Tara. Am I speaking with Priya?One moment. Thanks Priya. What happened?');
  assert.deepEqual(got.at(-1), { type: 'text', token: '', last: true });
  // Closing the socket after identification leaves a ticket for the duty agent.
  const until = Date.now() + 2000;
  while (!tickets.created.length && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
  assert.equal(tickets.created.length, 1);
  assert.match(tickets.created[0].description, /Trip: TRIP-1/);
});

test('/handoff dials the human agent on transfer, or promises a call back', () => {
  const dial = handoffTwiml(JSON.stringify({ reason: 'transfer', ticketKey: 'TD-7' }), { humanAgentNumber: '+15005550006' });
  assert.match(dial, /<Dial timeout="25">\+15005550006<\/Dial><Say>The duty agent could not pick up right now. Your ticket is T D 7\./);
  const callback = handoffTwiml(JSON.stringify({ reason: 'transfer', ticketKey: 'TD-7' }), { humanAgentNumber: '' });
  assert.match(callback, /will call you back on this number shortly\. Your ticket is T D 7\. Goodbye\.<\/Say><Hangup\/>/);
  assert.match(handoffTwiml(JSON.stringify({ reason: 'hangup' }), {}), /<Response><Hangup\/><\/Response>/);
  assert.match(handoffTwiml(undefined, {}), /we lost the connection/);
  assert.match(handoffTwiml('not json', {}), /we lost the connection/);
});

test('/handoff over HTTP returns TwiML', async () => {
  const res = await fetch(`${base}/handoff`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ CallSid: 'CA1', HandoffData: '{"reason":"transfer"}' }) });
  assert.match(await res.text(), /<Dial timeout="25">\+15005550006<\/Dial>/);
});

test('live view needs its token', async () => {
  assert.equal((await fetch(`${base}/live`)).status, 404);
  assert.equal((await fetch(`${base}/live?token=wrong`)).status, 404);
  const ok = await fetch(`${base}/live?token=livetoken`);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /TripDesk Hotline: live call/);
});

test('health and home page', async () => {
  const h = await (await fetch(`${base}/health`)).json();
  assert.equal(h.ok, true);
  assert.equal(h.model, 'claude-haiku-5-5');
  assert.match(await (await fetch(base)).text(), /TripDesk Hotline/);
});

test('with TWILIO_AUTH_TOKEN set, unsigned webhooks and sockets are refused', async () => {
  const signedApp = buildServer({ config: { ...config, publicUrl: 'https://hotline.example.com', twilio: { authToken: TOKEN } }, store: makeStore(), tickets: new MemoryTickets(), llm, logger: false });
  await signedApp.listen({ port: 0, host: '127.0.0.1' });
  const local = `http://127.0.0.1:${signedApp.server.address().port}`;
  try {
    const params = { CallSid: 'CA9', From: '+15550001111' };
    const body = new URLSearchParams(params).toString();
    const headers = { 'content-type': 'application/x-www-form-urlencoded' };

    assert.equal((await fetch(`${local}/twiml`, { method: 'POST', headers, body })).status, 403);
    assert.equal((await fetch(`${local}/twiml`, { method: 'POST', headers: { ...headers, 'x-twilio-signature': 'bogus' }, body })).status, 403);

    const sig = twilio.getExpectedTwilioSignature(TOKEN, 'https://hotline.example.com/twiml', params);
    const ok = await fetch(`${local}/twiml`, { method: 'POST', headers: { ...headers, 'x-twilio-signature': sig }, body });
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /url="wss:\/\/hotline\.example\.com\/ws"/);

    const refused = await new Promise((resolve) => {
      const ws = new WebSocket(`${local.replace('http', 'ws')}/ws`);
      ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
      ws.on('open', () => resolve('opened'));
    });
    assert.equal(refused, 403);

    const wsSig = twilio.getExpectedTwilioSignature(TOKEN, 'wss://hotline.example.com/ws', {});
    const opened = await new Promise((resolve) => {
      const ws = new WebSocket(`${local.replace('http', 'ws')}/ws`, { headers: { 'x-twilio-signature': wsSig } });
      ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
      ws.on('open', () => {
        ws.close();
        resolve('opened');
      });
    });
    assert.equal(opened, 'opened');
  } finally {
    await signedApp.close();
  }
});
