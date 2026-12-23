// Tools the voice agent can call. Each tool returns plain JSON for the model.
// Guardrail: trip details are only returned once the caller is identified, either by caller ID
// or by a booking reference plus the name of a traveller on that trip. This is enforced here,
// not left to the prompt.
import { INCIDENTS, assess, upcoming, currentPlace } from './situation.js';
import { buildTicket, spokenKey } from './tickets.js';
import { fmt } from './booking.js';

export const TOOL_DEFS = [
  {
    name: 'find_booking',
    description:
      'Identify the caller and their trip. Use the caller ID (use_caller_id: true) or a booking reference the caller says (flight number like "EK 567", hotel reference like "MBS-88213", or a trip key like "TRIP-1") plus the caller\'s name. Pass the reference exactly as heard; the tool understands spoken digits and letters. Returns a short trip overview once identified.',
    input_schema: {
      type: 'object',
      properties: {
        reference: { type: 'string', description: 'Booking reference as the caller said it.' },
        traveller_name: { type: 'string', description: "The caller's name, as they said it." },
        use_caller_id: { type: 'boolean', description: 'Look the caller up by the number they are calling from.' },
      },
    },
  },
  {
    name: 'get_options',
    description:
      'After the caller is identified and you know what happened: returns urgency (P1 highest), the booking affected, other bookings at risk, the options to explain, and who to contact. Explain the options from this result; do not invent others.',
    input_schema: {
      type: 'object',
      properties: {
        incident: { type: 'string', enum: INCIDENTS, description: 'What happened.' },
        booking_key: { type: 'string', description: 'Optional: the booking key (e.g. TRIP-2) if the caller named a specific booking.' },
      },
      required: ['incident'],
    },
  },
  {
    name: 'create_ticket',
    description:
      'Open (or update) a Jira Service Management request for the human duty agent, with your summary; the call transcript is attached automatically. Call it once you understand the problem and the caller agrees on next steps. Returns the ticket key to read back.',
    input_schema: {
      type: 'object',
      properties: {
        incident: { type: 'string', enum: INCIDENTS },
        summary: { type: 'string', description: 'Two or three plain sentences for the human agent: what happened, where the caller is, what they need.' },
        actions: { type: 'array', items: { type: 'string' }, description: 'What the duty agent should do, e.g. "Rebook 6 travellers on the next DXB flight".' },
        callback_number: { type: 'string', description: 'Only if the caller gave a different number to call back on.' },
      },
      required: ['incident', 'summary'],
    },
  },
  {
    name: 'transfer_to_human',
    description:
      'Hand the call to the human duty agent. Use when the caller asks for a person, is very distressed, or the problem is outside your tools. Say a short line first ("I\'m connecting you now"). A ticket with the transcript is created automatically if there is none.',
    input_schema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
  },
  {
    name: 'end_call',
    description: 'End the call after you have said goodbye. Use only when the caller is done.',
    input_schema: { type: 'object', properties: { reason: { type: 'string' } } },
  },
];

const notIdentified = {
  ok: false,
  error: 'not_identified',
  say_hint: 'Ask for a booking reference (flight number or hotel reference) and their name first, then call find_booking.',
};

export async function runTool(name, input, session) {
  switch (name) {
    case 'find_booking':
      return findBooking(input || {}, session);
    case 'get_options':
      return getOptions(input || {}, session);
    case 'create_ticket':
      return createTicket(input || {}, session);
    case 'transfer_to_human':
      return transfer(input || {}, session);
    case 'end_call':
      session.requestEnd({ kind: 'hangup', reason: input?.reason || 'caller done' });
      return { ok: true, note: 'The call will end after your last sentence.' };
    default:
      return { ok: false, error: `unknown tool ${name}` };
  }
}

function identify(session, trip, travellerName, via) {
  session.identity = { tripKey: trip.key, traveller: travellerName, via };
  return overview(session, trip, travellerName, via);
}

function overview(session, trip, travellerName, via) {
  const now = session.now();
  return {
    ok: true,
    identified: true,
    via,
    caller_name: travellerName,
    trip: { key: trip.key, summary: trip.summary, travellers: trip.travellers.length, info: trip.info },
    local_time_now: fmt(now),
    where_they_probably_are: currentPlace(trip, now),
    next_bookings: upcoming(trip, now, 4),
  };
}

function findBooking({ reference, traveller_name, use_caller_id }, session) {
  const { store } = session;
  if (use_caller_id || !reference) {
    const hit = session.callerPhone ? store.findByPhone(session.callerPhone) : null;
    if (hit) {
      // If the caller gave a name that is not the caller-ID owner, check it's someone on the same trip
      // (people borrow phones in a group).
      if (traveller_name) {
        const t = store.matchTraveller(hit.trip, traveller_name);
        if (t) return identify(session, hit.trip, t.name, 'caller ID + name');
      }
      return identify(session, hit.trip, hit.traveller.name, 'caller ID');
    }
    if (!reference) {
      return { ok: false, identified: false, error: 'caller_id_unknown', say_hint: 'This number is not on any trip. Ask for a booking reference and their name.' };
    }
  }

  const { matches, exact } = store.findByReference(reference);
  if (!matches.length) {
    return {
      ok: false,
      identified: false,
      error: 'reference_not_found',
      heard: reference,
      say_hint: 'Read back what you heard, letter by letter, and ask them to repeat it slowly or try another reference (flight number, hotel reference, or trip number).',
    };
  }
  const trips = [...new Map(matches.map((m) => [m.trip.key, m.trip])).values()];
  if (!traveller_name) {
    return {
      ok: true,
      identified: false,
      needs: 'traveller_name',
      matched_reference: matches[0].booking?.ref || matches[0].trip.key,
      exact,
      say_hint: 'Found a matching booking. Ask for the caller\'s full name before sharing any details.',
    };
  }
  for (const trip of trips) {
    const t = store.matchTraveller(trip, traveller_name);
    if (t) {
      const result = identify(session, trip, t.name, `booking reference ${matches.find((m) => m.trip === trip).booking?.ref || trip.key} + name`);
      const m = matches.find((x) => x.trip === trip);
      if (m.booking) result.booking_mentioned = { key: m.booking.key, summary: m.booking.summary, ref: m.booking.ref };
      if (!exact) result.confirm_with_caller = `The reference was a partial match for ${m.booking?.ref}. Confirm it with the caller.`;
      return result;
    }
  }
  session.failedIdentify = (session.failedIdentify || 0) + 1;
  return {
    ok: false,
    identified: false,
    error: 'name_not_on_booking',
    attempts: session.failedIdentify,
    say_hint:
      session.failedIdentify >= 2
        ? 'Do not share any booking details. Offer to transfer them to the human duty agent instead.'
        : 'That name is not on the booking. Ask them to spell their surname, or give the name of the person who made the booking.',
  };
}

function getOptions({ incident, booking_key }, session) {
  const trip = session.trip();
  if (!trip) return notIdentified;
  const result = assess({ trip, incident, bookingKey: booking_key || null, now: session.now() });
  session.lastAssessment = result;
  session.incident = result.incident;
  return { ok: true, ...result, relatedProblems: undefined };
}

async function ensureTicket(session, { incident, summary, actions = [], callback_number }) {
  const trip = session.trip();
  const assessment =
    session.lastAssessment && (!incident || session.lastAssessment.incident === incident)
      ? session.lastAssessment
      : trip
        ? assess({ trip, incident: incident || 'other', now: session.now() })
        : null;
  const fields = {
    incident: incident || session.incident || 'other',
    urgency: assessment?.urgency || 'P2',
    summary,
    trip,
    booking: assessment?.booking || null,
    traveller: session.identity?.traveller || null,
    callerPhone: callback_number || session.callerPhone,
    verifiedBy: session.identity?.via || null,
    assessment,
    actions,
    transcript: session.transcript,
  };
  if (session.ticket) {
    const update = buildTicket(fields);
    await session.tickets.comment(session.ticket.key, `Update from the call:\n${summary}\n\n${update.description}`).catch((e) => session.log.warn({ err: e.message }, 'ticket comment failed'));
    session.ticket.updated = true;
    return session.ticket;
  }
  const ticket = buildTicket(fields);
  const created = await session.tickets.create(ticket);
  session.ticket = { ...created, urgency: ticket.urgency };
  session.log.info({ ticket: created.key }, 'ticket created');
  return session.ticket;
}

async function createTicket(input, session) {
  if (!input.summary) return { ok: false, error: 'summary is required' };
  try {
    const t = await ensureTicket(session, input);
    return {
      ok: true,
      ticket_key: t.key,
      say_ticket_as: spokenKey(t.key),
      urgency: t.urgency,
      updated_existing: !!t.updated,
      next: 'Tell the caller the ticket number and that the duty agent has the full summary and transcript and will call them back. For P1, say within 15 minutes; P2 within an hour.',
    };
  } catch (err) {
    session.log.error({ err: err.message }, 'ticket failed');
    return { ok: false, error: 'ticket_system_unavailable', say_hint: 'Apologise, say the duty agent is being alerted anyway, and offer to transfer them now.' };
  }
}

async function transfer({ reason }, session) {
  let ticketKey = session.ticket?.key || null;
  if (!ticketKey) {
    try {
      const t = await ensureTicket(session, {
        incident: session.incident || 'other',
        summary: `Caller asked for a human agent. Reason: ${reason || 'not given'}.`,
      });
      ticketKey = t.key;
    } catch (err) {
      session.log.error({ err: err.message }, 'ticket before transfer failed');
    }
  }
  session.requestEnd({ kind: 'transfer', reason, ticketKey });
  return { ok: true, ticket_key: ticketKey, note: 'The transfer happens right after your current sentence. Do not ask more questions.' };
}

// Used by the session when a call ends without a ticket (caller hung up, silence timeout).
export async function safetyNetTicket(session, why) {
  if (session.ticket) {
    await session.tickets.comment(session.ticket.key, `Call ended (${why}). Final transcript:\n\n${buildTicket({ transcript: session.transcript }).transcript}`).catch(() => {});
    return session.ticket;
  }
  const callerTurns = session.transcript.filter((t) => t.who === 'caller').length;
  if (!session.identity && callerTurns < 2) return null; // wrong number or instant hang-up
  return ensureTicket(session, {
    incident: session.incident || 'other',
    summary: `Call ended (${why}) before the agent opened a ticket. Please call the traveller back and read the transcript.`,
  });
}
