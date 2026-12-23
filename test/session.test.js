import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CallSession, speakable } from '../src/session.js';
import { FakeLLM, FakeTimers, MemoryTickets, makeStore, DEMO_NOW, PRIYA_PHONE, toolResults } from './helpers.js';

function call(steps, { from = PRIYA_PHONE, llmOptions, config } = {}) {
  const sent = [];
  const events = [];
  const llm = new FakeLLM(steps, llmOptions);
  const tickets = new MemoryTickets();
  const timers = new FakeTimers();
  const session = new CallSession({
    store: makeStore(),
    tickets,
    llm,
    send: (m) => sent.push(m),
    timers,
    config: { demoNow: DEMO_NOW, silenceMs: 15000, ...config },
    onEvent: (type, data) => events.push({ type, ...data }),
  });
  session.onSetup({ type: 'setup', callSid: 'CA1', from, to: '+15005550006', direction: 'inbound' });
  const spoken = () => sent.filter((m) => m.type === 'text').map((m) => m.token).join('');
  return { session, sent, events, llm, tickets, timers, spoken };
}

const happyPath = [
  { text: 'Oh no, I am sorry. One moment, pulling up your trip. ', tools: [{ name: 'find_booking', input: { use_caller_id: true } }] },
  { text: 'I see the Dubai flight at ten past four. ', tools: [{ name: 'get_options', input: { incident: 'flight_cancelled' } }] },
  { text: 'Join the rebooking queue and call the airline at the same time. I am opening a ticket for the duty agent. ', tools: [{ name: 'create_ticket', input: { incident: 'flight_cancelled', summary: 'EK 567 cancelled at the gate. 6 travellers at Bengaluru airport.', actions: ['Rebook 6 travellers on the next flight to Dubai'] } }] },
  { text: 'Your ticket is T D one. The duty agent will call you within 15 minutes.' },
];

test('greets a known caller by name from caller ID', () => {
  const { sent } = call([]);
  assert.deepEqual(sent[0], { type: 'text', token: 'TripDesk Hotline, this is Tara. Am I speaking with Priya?', last: true });
});

test('greets an unknown caller and asks what happened', () => {
  const { sent, session } = call([], { from: '+15550001111' });
  assert.match(sent[0].token, /What's happened\?$/);
  assert.match(session.system()[1].text, /not on any trip/);
});

test('happy path: identify, explain options, open a JSM ticket with the transcript', async () => {
  const c = call(happyPath);
  await c.session.onPrompt("Yes, it's Priya. Our flight to Dubai was just cancelled at the gate.");

  // Streamed as tokens, closed with last:true exactly once.
  const texts = c.sent.filter((m) => m.type === 'text');
  assert.ok(texts.length > 10, 'streams word by word');
  assert.equal(texts.filter((m) => m.last).length, 2, 'greeting + this turn');
  assert.deepEqual(texts.at(-1), { type: 'text', token: '', last: true });
  assert.match(c.spoken(), /Your ticket is T D one/);

  const [found, options, ticket] = toolResults(c.session);
  assert.equal(found.identified, true);
  assert.equal(found.via, 'caller ID');
  assert.equal(found.trip.key, 'TRIP-1');
  assert.equal(options.urgency, 'P1');
  assert.equal(options.booking.ref, 'EK 567');
  assert.equal(options.relatedProblems, undefined, 'clash list is for the ticket, not the caller');
  assert.equal(ticket.ticket_key, 'TD-1');
  assert.equal(ticket.say_ticket_as, 'T D 1');

  assert.equal(c.tickets.created.length, 1);
  const t = c.tickets.created[0];
  assert.match(t.description, /^Trip: TRIP-1/);
  assert.match(t.description, /Identified by: caller ID/);
  assert.match(t.transcript, /Caller: Yes, it's Priya/);
  assert.equal(t.priority, 'Highest');

  // System prompt: static block cached, call context has the demo time and caller ID.
  const system = c.llm.calls[0].system;
  assert.deepEqual(system[0].cache_control, { type: 'ephemeral' });
  assert.match(system[1].text, /Fri 08 Jan 02:00/);
  assert.match(system[1].text, /matches Priya Sharma/);

  // Live view events.
  assert.deepEqual(c.events.filter((e) => e.type === 'tool').map((e) => e.name), ['find_booking', 'get_options', 'create_ticket']);
});

test('guardrail: no trip details before the caller is identified', async () => {
  const c = call([{ tools: [{ name: 'get_options', input: { incident: 'flight_cancelled' } }] }, { text: 'Can I have your booking reference?' }], { from: '+15550001111' });
  await c.session.onPrompt('What are my options?');
  const [res] = toolResults(c.session);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'not_identified');
});

test('booking reference needs a matching traveller name; two wrong names means no details', async () => {
  const c = call(
    [
      { tools: [{ name: 'find_booking', input: { reference: 'E K five six seven' } }] },
      { text: 'And your name?' },
      { tools: [{ name: 'find_booking', input: { reference: 'E K five six seven', traveller_name: 'John Smith' } }] },
      { text: 'Could you spell your surname?' },
      { tools: [{ name: 'find_booking', input: { reference: 'E K five six seven', traveller_name: 'Jon Smyth' } }] },
      { text: 'I can transfer you to the duty agent.' },
    ],
    { from: '+15550001111' },
  );
  await c.session.onPrompt('My booking is E K five six seven.');
  await c.session.onPrompt('John Smith');
  await c.session.onPrompt('S M Y T H');
  const [first, second, third] = toolResults(c.session);
  assert.equal(first.needs, 'traveller_name');
  assert.equal(first.trip, undefined, 'no details yet');
  assert.equal(second.error, 'name_not_on_booking');
  assert.match(third.say_hint, /Do not share any booking details/);
  assert.equal(c.session.identity, null);
});

test('booking reference plus a name on the trip identifies the caller', async () => {
  const c = call([{ tools: [{ name: 'find_booking', input: { reference: 'M B S double eight two one three', traveller_name: 'Arjun' } }] }, { text: 'Thanks Arjun.' }], { from: '+15550001111' });
  await c.session.onPrompt("It's Arjun, the hotel ref is M B S double eight two one three.");
  const [res] = toolResults(c.session);
  assert.equal(res.identified, true);
  assert.equal(res.caller_name, 'Arjun Rao');
  assert.equal(res.booking_mentioned.key, 'TRIP-3');
  assert.match(res.via, /booking reference MBS-88213 \+ name/);
});

test('interruption: the reply stops and history keeps only what the caller heard', async () => {
  const c = call(
    [
      { text: 'There are a few things we can do. First, join the rebooking queue at the desk and call the airline at the same time, whichever is faster.' },
      { text: 'Sure, let us start with the hotel.' },
    ],
    { llmOptions: { chunkDelayMs: 5 } },
  );
  const first = c.session.onPrompt('What should we do?');
  while (!c.spoken().includes('First,')) await new Promise((r) => setTimeout(r, 2));
  c.session.onInterrupt('There are a few things');
  await c.session.onPrompt('Wait, what about the hotel?');
  await first;

  const secondCall = c.llm.calls[1].messages;
  assert.deepEqual(secondCall[1], { role: 'assistant', content: [{ type: 'text', text: 'There are a few things' }] });
  assert.equal(secondCall[2].role, 'user');
  assert.match(JSON.stringify(secondCall[2].content), /what about the hotel/);
  assert.match(c.session.transcript.find((t) => /\[interrupted\]/.test(t.text)).text, /^There are a few/);
});

test('a new prompt while the model is still thinking replaces the stale reply', async () => {
  const c = call([{ text: 'Let me check something for you right now, one moment please.' }, { text: 'Got it, two of you.' }], { llmOptions: { chunkDelayMs: 5 } });
  c.session.onPrompt('Our flight is cancelled');
  await new Promise((r) => setTimeout(r, 12));
  await c.session.onPrompt('there are two of us');
  const last = c.llm.calls.at(-1).messages.at(-1);
  assert.equal(last.role, 'user');
  assert.match(JSON.stringify(last.content), /two of us/);
  assert.match(c.spoken(), /Got it, two of you\./);
});

test('transfer to a human: ticket first, then end with handoff data after the last sentence', async () => {
  const c = call([{ text: "I'm connecting you to the duty agent now. ", tools: [{ name: 'transfer_to_human', input: { reason: 'caller asked for a person' } }] }]);
  await c.session.onPrompt('I want to speak to a real person.');
  assert.equal(c.tickets.created.length, 1);
  assert.match(c.tickets.created[0].description, /Caller asked for a human agent/);
  assert.equal(c.sent.some((m) => m.type === 'end'), false, 'waits for speech to finish');
  await c.timers.flush();
  const end = c.sent.find((m) => m.type === 'end');
  assert.deepEqual(JSON.parse(end.handoffData), { reason: 'transfer', detail: 'caller asked for a person', ticketKey: 'TD-1', urgency: 'P2', traveller: null, tripKey: null });
  assert.equal(c.llm.calls.length, 1, 'no second model call after the transfer tool');
});

test('pressing 0 transfers straight away', async () => {
  const c = call([]);
  await c.session.onDtmf('0');
  assert.match(c.spoken(), /Connecting you to the duty agent now/);
  await c.timers.flush();
  assert.equal(JSON.parse(c.sent.find((m) => m.type === 'end').handoffData).reason, 'transfer');
  assert.equal(c.llm.calls.length, 0);
});

test('end_call hangs up after the goodbye', async () => {
  const c = call([{ text: 'Take care, goodbye.', tools: [{ name: 'end_call', input: { reason: 'done' } }] }]);
  await c.session.onPrompt("That's all, thanks.");
  await c.timers.flush();
  assert.equal(JSON.parse(c.sent.find((m) => m.type === 'end').handoffData).reason, 'hangup');
});

test('caller hangs up after being identified: safety-net ticket with the transcript', async () => {
  const c = call([{ tools: [{ name: 'find_booking', input: { use_caller_id: true } }] }, { text: 'Thanks Priya, what happened?' }]);
  await c.session.onPrompt("Yes it's Priya, our flight...");
  await c.session.onClose();
  assert.equal(c.tickets.created.length, 1);
  assert.match(c.tickets.created[0].summary, /Priya Sharma \(TRIP-1\)/);
  assert.match(c.tickets.created[0].description, /caller hung up/);
});

test('an instant hang-up from an unknown number creates no ticket', async () => {
  const c = call([], { from: '+15550001111' });
  await c.session.onClose();
  assert.equal(c.tickets.created.length, 0);
});

test('a ticket is only created once; later calls add a comment', async () => {
  const c = call([
    { tools: [{ name: 'find_booking', input: { use_caller_id: true } }] },
    { tools: [{ name: 'create_ticket', input: { incident: 'flight_cancelled', summary: 'first' } }] },
    { tools: [{ name: 'create_ticket', input: { incident: 'flight_cancelled', summary: 'second' } }] },
    { text: 'Updated.' },
  ]);
  await c.session.onPrompt('flight cancelled');
  await c.session.onClose();
  assert.equal(c.tickets.created.length, 1);
  assert.match(c.tickets.comments[0].body, /second/);
  assert.match(c.tickets.comments.at(-1).body, /Final transcript/);
});

test('silence: one gentle reprompt, then a goodbye and hang-up', async () => {
  const c = call([]);
  await c.timers.flush(); // after the greeting
  assert.match(c.spoken(), /Are you still there\?/);
  await c.timers.flush(); // after the reprompt
  assert.match(c.spoken(), /I'll end the call/);
  await c.timers.flush(); // hang up after the goodbye is spoken
  assert.equal(JSON.parse(c.sent.find((m) => m.type === 'end').handoffData).detail, 'silence');
});

test('speech resets the silence timer', async () => {
  const c = call([{ text: 'Go on.' }]);
  await c.session.onPrompt('Hello?');
  assert.equal(c.timers.pending.size, 1, 'one timer: the new silence check');
});

test('model failure: apologise and transfer to the duty agent', async () => {
  const c = call([{ error: 'overloaded' }]);
  await c.session.onPrompt('Help');
  assert.match(c.spoken(), /having trouble on my side/);
  await c.timers.flush();
  assert.equal(JSON.parse(c.sent.find((m) => m.type === 'end').handoffData).reason, 'transfer');
  assert.equal(c.tickets.created.length, 1);
});

test('partial prompts are ignored until the caller finishes', async () => {
  const c = call([{ text: 'OK.' }]);
  await c.session.onPrompt('our flight', false);
  assert.equal(c.llm.calls.length, 0);
});

test('speakable strips markdown that would be read aloud', () => {
  assert.equal(speakable('**Rebook** on the next flight\n- then call'), 'Rebook on the next flight - then call');
});
