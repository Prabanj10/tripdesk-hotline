import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import twilio from 'twilio';
import { buildTicket, formatTranscript, spokenKey, JsmTickets, LocalTickets, ticketsFromEnv } from '../src/tickets.js';
import { assess } from '../src/situation.js';
import { computeSignature, isValidSignature } from '../src/twilio-signature.js';
import { makeStore, DEMO_NOW } from './helpers.js';

const store = makeStore();
const trip = store.getTrip('TRIP-1');
const assessment = assess({ trip, incident: 'flight_cancelled', now: DEMO_NOW });
const transcript = [
  { who: 'agent', text: 'TripDesk Hotline, this is Tara.', at: 1000 },
  { who: 'caller', text: 'Our flight was cancelled.', at: 4500 },
  { who: 'agent', text: 'I am sorry.', at: 66000 },
];

const ticket = buildTicket({
  incident: 'flight_cancelled',
  urgency: assessment.urgency,
  summary: 'EK 567 cancelled at the gate, 6 travellers at BLR T2.',
  trip,
  booking: assessment.booking,
  traveller: 'Priya Sharma',
  callerPhone: '+919845000000',
  verifiedBy: 'caller ID',
  assessment,
  actions: ['Rebook 6 on the next DXB flight', 'Tell Marina Bay Suites about the late arrival'],
  transcript,
});

test('ticket text links the trip for the TripDesk panel and carries everything the agent needs', () => {
  assert.equal(ticket.summary, '[Hotline P1] Flight cancelled: Priya Sharma (TRIP-1)');
  assert.equal(ticket.priority, 'Highest');
  assert.match(ticket.description, /^Trip: TRIP-1\n/);
  assert.match(ticket.description, /Booking affected: TRIP-2 Flight BLR → DXB \(ref EK 567\)/);
  assert.match(ticket.description, /TRIP-3 Hotel: Marina Bay Suites, Dubai.*tel \+971 4 555 0142/);
  assert.match(ticket.description, /- Rebook 6 on the next DXB flight/);
  assert.match(ticket.description, /Other problems on this trip \(TripDesk checks\)/);
  assert.match(ticket.description, /Callback number: \+919845000000/);
});

test('transcript has relative timestamps and speaker names', () => {
  assert.equal(formatTranscript(transcript), '[00:00] Agent: TripDesk Hotline, this is Tara.\n[00:04] Caller: Our flight was cancelled.\n[01:05] Agent: I am sorry.');
  assert.equal(formatTranscript([]), '(no transcript)');
  assert.equal(spokenKey('TD-42'), 'T D 42');
});

function mockJira({ failPriority = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const path = url.replace('https://acme.atlassian.net', '');
    calls.push({ method: opts.method, path, body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers.Authorization });
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (path.startsWith('/rest/servicedeskapi/servicedesk?')) return json(200, { values: [{ id: '7', projectKey: 'OTHER' }, { id: '9', projectKey: 'TD' }] });
    if (path.startsWith('/rest/servicedeskapi/servicedesk/9/requesttype')) return json(200, { values: [{ id: '31', name: 'Emergency travel support' }, { id: '32', name: 'Other' }] });
    if (path === '/rest/servicedeskapi/request' && opts.method === 'POST') return json(201, { issueKey: 'TD-12', _links: { web: 'https://acme.atlassian.net/servicedesk/customer/portal/1/TD-12' } });
    if (path === '/rest/api/3/issue/TD-12') return failPriority ? json(400, { errors: { priority: 'not on screen' } }) : json(204, {});
    if (path === '/rest/servicedeskapi/request/TD-12/comment') return json(201, { id: '1' });
    return json(404, { error: 'unexpected ' + path });
  };
  return { calls, fetchImpl };
}

test('JSM: finds the desk and request type, creates the request, sets priority, adds the transcript privately', async () => {
  const { calls, fetchImpl } = mockJira();
  const jsm = new JsmTickets({ site: 'https://acme.atlassian.net/', email: 'bot@example.com', apiToken: 'secret', projectKey: 'TD', requestType: 'emergency travel support', fetchImpl });
  const created = await jsm.create(ticket);
  assert.deepEqual(created, { key: 'TD-12', url: 'https://acme.atlassian.net/servicedesk/customer/portal/1/TD-12' });
  const post = calls.find((c) => c.path === '/rest/servicedeskapi/request');
  assert.deepEqual(post.body, { serviceDeskId: '9', requestTypeId: '31', requestFieldValues: { summary: ticket.summary, description: ticket.description } });
  assert.deepEqual(calls.find((c) => c.method === 'PUT').body, { fields: { priority: { name: 'Highest' } } });
  const comment = calls.find((c) => c.path.endsWith('/comment'));
  assert.equal(comment.body.public, false);
  assert.match(comment.body.body, /\[00:04\] Caller: Our flight was cancelled\./);
  assert.equal(calls[0].auth, 'Basic ' + Buffer.from('bot@example.com:secret').toString('base64'));

  // Ids are cached: a second ticket makes no lookups.
  const before = calls.length;
  await jsm.create(ticket);
  assert.equal(calls.slice(before).filter((c) => c.method === 'GET').length, 0);
});

test('JSM: a priority the project rejects does not lose the ticket', async () => {
  const { fetchImpl } = mockJira({ failPriority: true });
  const jsm = new JsmTickets({ site: 'acme.atlassian.net', email: 'e', apiToken: 't', projectKey: 'TD', fetchImpl });
  assert.equal((await jsm.create(ticket)).key, 'TD-12');
});

test('JSM: a missing service desk is a clear error', async () => {
  const { fetchImpl } = mockJira();
  const jsm = new JsmTickets({ site: 'acme.atlassian.net', email: 'e', apiToken: 't', projectKey: 'NOPE', fetchImpl });
  await assert.rejects(jsm.create(ticket), /No JSM service desk with project key NOPE/);
});

test('local tickets are numbered JSON files with comments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hotline-'));
  try {
    const local = new LocalTickets(dir);
    const a = await local.create(ticket);
    const b = await local.create(ticket);
    assert.equal(a.key, 'LOCAL-1');
    assert.equal(b.key, 'LOCAL-2');
    await local.comment('LOCAL-1', 'Caller hung up.');
    const saved = JSON.parse(readFileSync(join(dir, 'LOCAL-1.json'), 'utf8'));
    assert.equal(saved.priority, 'Highest');
    assert.equal(saved.comments[0].body, 'Caller hung up.');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ticketsFromEnv picks JSM only when every Jira setting is present', () => {
  assert.equal(ticketsFromEnv({}, { localDir: 'x' }).kind, 'local');
  assert.equal(ticketsFromEnv({ JIRA_SITE: 'a', JIRA_EMAIL: 'b', JIRA_API_TOKEN: 'c' }, { localDir: 'x' }).kind, 'local');
  assert.equal(ticketsFromEnv({ JIRA_SITE: 'a', JIRA_EMAIL: 'b', JIRA_API_TOKEN: 'c', JSM_PROJECT_KEY: 'TD' }, { localDir: 'x' }).kind, 'jsm');
});

test('Twilio signatures match the official SDK', () => {
  const token = 'test_auth_token_123';
  const url = 'https://hotline.example.com/twiml';
  const params = { CallSid: 'CA123', From: '+919845000000', To: '+15005550006', CallStatus: 'ringing' };
  const expected = twilio.getExpectedTwilioSignature(token, url, params);
  assert.equal(computeSignature(token, url, params), expected);
  assert.ok(isValidSignature(token, expected, url, params));
  assert.ok(twilio.validateRequest(token, computeSignature(token, url, params), url, params));
  assert.ok(!isValidSignature(token, expected, url, { ...params, From: '+10000000000' }));
  assert.ok(!isValidSignature(token, undefined, url, params));
  // WebSocket upgrade: wss URL, no params; Twilio may include :443.
  const ws = 'wss://hotline.example.com/ws';
  assert.ok(isValidSignature(token, computeSignature(token, 'wss://hotline.example.com:443/ws', {}), ws, {}));
});
