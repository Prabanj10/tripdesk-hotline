#!/usr/bin/env node
// Text-only call simulator: talks to the running server's /ws exactly like Twilio Conversation Relay
// (setup, prompt, interrupt, dtmf), so you can test the agent without a phone or Twilio credit.
//
//   npm run simulate                          interactive; you type what the caller says
//   npm run simulate -- --script demo         plays scripts/calls/demo.txt
//   npm run simulate -- --from +15550001111   call from an unknown number
//   npm run simulate -- --url wss://abc.ngrok.app/ws
//
// While typing: "/0" presses 0, "/interrupt" cuts the agent off, "/quit" hangs up.
import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const url = opt('url', `ws://localhost:${process.env.PORT || 8080}/ws`);
const from = opt('from', process.env.DEMO_CALLER_PHONE || '+910000000101');
const scriptName = opt('script', null);
const scriptFile = scriptName && (existsSync(scriptName) ? scriptName : new URL(`./calls/${scriptName}.txt`, import.meta.url));
const lines = scriptFile ? readFileSync(scriptFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : null;

const ws = new WebSocket(url);
let speaking = false;
let waiters = [];
const turnDone = () => new Promise((r) => (speaking ? waiters.push(r) : r()));
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s`;
let firstTokenAt = null;
let promptAt = null;

ws.on('open', async () => {
  console.log(`connected to ${url}, calling from ${from}\n`);
  speaking = true;
  ws.send(JSON.stringify({ type: 'setup', sessionId: 'VXsim', callSid: `CAsim${Date.now()}`, from, to: '+15005550006', direction: 'inbound', callType: 'PSTN', customParameters: {} }));
  if (lines) {
    for (const line of lines) {
      await turnDone();
      await new Promise((r) => setTimeout(r, 400));
      send(line);
    }
    await turnDone();
    setTimeout(() => ws.close(), 500);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', (line) => send(line.trim()));
    rl.on('close', () => ws.close());
  }
});

function send(line) {
  if (!line) return;
  if (line === '/quit') return ws.close();
  if (line === '/interrupt') {
    ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: '', durationUntilInterruptMs: 500 }));
    return;
  }
  if (/^\/\d$/.test(line)) {
    console.log(`${stamp()}  caller presses ${line[1]}`);
    speaking = true;
    ws.send(JSON.stringify({ type: 'dtmf', digit: line[1] }));
    return;
  }
  console.log(`${stamp()}  CALLER: ${line}`);
  speaking = true;
  promptAt = Date.now();
  firstTokenAt = null;
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: line, lang: 'en-US', last: true }));
}

let buffer = '';
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.type === 'text') {
    if (msg.token && firstTokenAt === null && promptAt) firstTokenAt = Date.now();
    buffer += msg.token;
    if (msg.last) {
      const latency = promptAt && firstTokenAt ? ` (first words after ${firstTokenAt - promptAt} ms)` : '';
      console.log(`${stamp()}  AGENT:  ${buffer.trim()}${latency}\n`);
      buffer = '';
      speaking = false;
      waiters.splice(0).forEach((r) => r());
    }
  } else if (msg.type === 'end') {
    console.log(`${stamp()}  [call ends] ${msg.handoffData}`);
    setTimeout(() => ws.close(), 200);
  }
});

ws.on('close', () => {
  console.log('hung up');
  process.exit(0);
});
ws.on('error', (err) => {
  console.error(`Could not connect to ${url}: ${err.message}. Is the server running (npm start)?`);
  process.exit(1);
});
