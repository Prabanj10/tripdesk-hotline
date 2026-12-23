// Tickets for the human duty agent.
// - JsmTickets: a Jira Service Management request through the REST API (site, email, API token
//   from env vars). Description carries "Trip: TRIP-1" so the TripDesk Forge panel links it to the trip.
//   The call transcript goes in as an internal comment (agents only).
// - LocalTickets: writes the same ticket as JSON under data/tickets/ when Jira isn't configured.
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PRIORITY = { P1: 'Highest', P2: 'High', P3: 'Medium' };

export function buildTicket({ incident, urgency, summary, trip, booking, traveller, callerPhone, verifiedBy, assessment, actions = [], transcript = [] }) {
  const title = `[Hotline ${urgency || 'P3'}] ${assessment?.title || incident || 'Traveller call'}${traveller ? `: ${traveller}` : ''}${trip ? ` (${trip.key})` : ''}`;
  const lines = [];
  if (trip) lines.push(`Trip: ${trip.key}`, '');
  lines.push(`Opened by the TripDesk Hotline voice agent. Urgency ${urgency || 'P3'}.`, '');
  lines.push('Summary from the call:', summary || '(none)', '');
  lines.push(`Caller: ${traveller || 'not identified'}`);
  lines.push(`Callback number: ${callerPhone || 'unknown'}`);
  lines.push(`Identified by: ${verifiedBy || 'not verified'}`);
  if (trip) lines.push(`Trip: ${trip.summary}`);
  if (booking) lines.push(`Booking affected: ${booking.key} ${booking.summary}${booking.ref ? ` (ref ${booking.ref})` : ''}, ${booking.start || ''}`);
  if (assessment?.affected?.length) {
    lines.push('', 'Also at risk (next 36 hours):');
    for (const b of assessment.affected) lines.push(`- ${b.key} ${b.summary}, ${b.start}${b.phone ? `, tel ${b.phone}` : ''}`);
  }
  if (assessment?.options?.length) {
    lines.push('', 'Options explained to the caller:');
    for (const o of assessment.options) lines.push(`- ${o.title}`);
  }
  if (actions.length) {
    lines.push('', 'Agreed with the caller / for the duty agent to do:');
    for (const a of actions) lines.push(`- ${a}`);
  }
  if (assessment?.relatedProblems?.length) {
    lines.push('', 'Other problems on this trip (TripDesk checks):');
    for (const p of assessment.relatedProblems) lines.push(`- ${p}`);
  }
  return {
    summary: title.slice(0, 250),
    description: lines.join('\n'),
    priority: PRIORITY[urgency] || 'Medium',
    urgency: urgency || 'P3',
    transcript: formatTranscript(transcript),
  };
}

export function formatTranscript(transcript) {
  if (!transcript.length) return '(no transcript)';
  const t0 = transcript[0].at;
  return transcript
    .map((t) => {
      const s = Math.max(0, Math.round((t.at - t0) / 1000));
      const stamp = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      return `[${stamp}] ${t.who === 'caller' ? 'Caller' : t.who === 'agent' ? 'Agent' : 'Note'}: ${t.text}`;
    })
    .join('\n');
}

// "TD-42" -> "T D 42": how the agent should read a ticket key aloud.
export function spokenKey(key) {
  const [prefix, num] = String(key).split('-');
  return `${prefix.split('').join(' ')} ${num || ''}`.trim();
}

export class JsmTickets {
  constructor({ site, email, apiToken, projectKey, requestType = '', fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
    this.base = `https://${String(site).replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
    this.auth = 'Basic ' + Buffer.from(`${email}:${apiToken}`).toString('base64');
    this.projectKey = projectKey;
    this.requestType = requestType;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.kind = 'jsm';
  }

  async api(method, path, body) {
    const res = await this.fetch(this.base + path, {
      method,
      headers: { Authorization: this.auth, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const err = new Error(`Jira ${method} ${path} failed: ${res.status} ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async resolveIds() {
    if (this.ids) return this.ids;
    const desks = await this.api('GET', '/rest/servicedeskapi/servicedesk?limit=100');
    const desk = (desks.values || []).find((d) => d.projectKey === this.projectKey);
    if (!desk) throw new Error(`No JSM service desk with project key ${this.projectKey}`);
    const q = this.requestType ? `&searchQuery=${encodeURIComponent(this.requestType)}` : '';
    let types = await this.api('GET', `/rest/servicedeskapi/servicedesk/${desk.id}/requesttype?limit=100${q}`);
    let list = types.values || [];
    if (!list.length && q) {
      types = await this.api('GET', `/rest/servicedeskapi/servicedesk/${desk.id}/requesttype?limit=100`);
      list = types.values || [];
    }
    if (!list.length) throw new Error(`Service desk ${this.projectKey} has no request types`);
    const wanted = list.find((t) => t.name.toLowerCase() === this.requestType.toLowerCase()) || list[0];
    this.ids = { serviceDeskId: desk.id, requestTypeId: wanted.id, requestTypeName: wanted.name };
    return this.ids;
  }

  async create(ticket) {
    const { serviceDeskId, requestTypeId } = await this.resolveIds();
    const created = await this.api('POST', '/rest/servicedeskapi/request', {
      serviceDeskId,
      requestTypeId,
      requestFieldValues: { summary: ticket.summary, description: ticket.description },
    });
    const key = created.issueKey;
    // Best effort: priority may not be editable in every project, and a failure must not lose the ticket.
    await this.api('PUT', `/rest/api/3/issue/${key}`, { fields: { priority: { name: ticket.priority } } }).catch(() => {});
    await this.comment(key, `Call transcript (TripDesk Hotline):\n\n${ticket.transcript}`).catch(() => {});
    return { key, url: created._links?.web || `${this.base}/browse/${key}` };
  }

  async comment(key, body) {
    await this.api('POST', `/rest/servicedeskapi/request/${key}/comment`, { body, public: false });
  }
}

export class LocalTickets {
  constructor(dir, prefix = 'LOCAL') {
    this.dir = dir;
    this.prefix = prefix;
    this.kind = 'local';
  }

  nextNumber() {
    try {
      return readdirSync(this.dir).filter((f) => f.endsWith('.json')).length + 1;
    } catch {
      return 1;
    }
  }

  async create(ticket) {
    mkdirSync(this.dir, { recursive: true });
    const key = `${this.prefix}-${this.nextNumber()}`;
    const file = join(this.dir, `${key}.json`);
    writeFileSync(file, JSON.stringify({ key, createdAt: new Date().toISOString(), ...ticket, comments: [] }, null, 2));
    return { key, url: file };
  }

  async comment(key, body) {
    const file = join(this.dir, `${key}.json`);
    const { readFileSync } = await import('node:fs');
    const data = JSON.parse(readFileSync(file, 'utf8'));
    data.comments.push({ at: new Date().toISOString(), body });
    writeFileSync(file, JSON.stringify(data, null, 2));
  }
}

export function ticketsFromEnv(env, { localDir }) {
  if (env.JIRA_SITE && env.JIRA_EMAIL && env.JIRA_API_TOKEN && env.JSM_PROJECT_KEY) {
    return new JsmTickets({
      site: env.JIRA_SITE,
      email: env.JIRA_EMAIL,
      apiToken: env.JIRA_API_TOKEN,
      projectKey: env.JSM_PROJECT_KEY,
      requestType: env.JSM_REQUEST_TYPE || '',
    });
  }
  return new LocalTickets(localDir);
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}
