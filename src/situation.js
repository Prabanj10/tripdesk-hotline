// Works out what a disruption means for a trip and what the caller can do about it.
// The playbooks are the same ones TripDesk keeps in Confluence, shortened for speech.
// Pure functions: everything the agent says about options comes from here, not from the model.
import { fmt, hoursBetween } from './booking.js';
import { detectClashes } from './clashes.js';

export const INCIDENTS = [
  'flight_cancelled',
  'flight_delayed',
  'missed_connection',
  'hotel_no_reservation',
  'lost_passport',
  'medical',
  'transfer_no_show',
  'other',
];

const HOUR = 3600 * 1000;

// Emergency numbers by country, picked from where the traveller is now.
const EMERGENCY = [
  { match: /dubai|abu dhabi|uae|dxb|auh|saadiyat|corniche/i, country: 'the UAE', text: '999 for police, 998 for an ambulance' },
  { match: /singapore|sin\b|changi/i, country: 'Singapore', text: '999 for police, 995 for an ambulance' },
  { match: /bengaluru|bangalore|mumbai|delhi|chennai|india|blr|bom/i, country: 'India', text: '112 for any emergency' },
];

// Playbook options per incident. Each option: { id, title, say }. `say` is what the agent explains.
const PLAYBOOKS = {
  flight_cancelled: {
    title: 'Flight cancelled',
    urgency: ({ hoursToBooking, atAirport }) => (atAirport || hoursToBooking <= 12 ? 'P1' : 'P2'),
    options: (ctx) => [
      {
        id: 'rebook',
        title: 'Rebook on the next flight',
        say: `Join the airline's rebooking queue and at the same time call the airline or use their app; whichever is faster wins. Ask for the next two departures, and try to keep all ${ctx.travellers} of you on the same flight. The travel desk can approve a new fare up to 25 percent above the original without a manager.`,
      },
      {
        id: 'hotel-tonight',
        title: 'A hotel near the airport if the next flight is many hours away',
        say: 'If the next seat is more than about six hours away, ask the airline for a hotel and meal voucher first. If they will not give one, the travel desk books an airport hotel for you.',
      },
      {
        id: 'protect-bookings',
        title: 'Protect the bookings at the other end',
        say: ctx.affected.length
          ? `We will tell ${ctx.affected.map((b) => b.summary).slice(0, 2).join(' and ')} that you are arriving late, so nothing is released as a no-show.`
          : 'We will check the bookings at your destination and move anything that clashes with the new arrival time.',
      },
      {
        id: 'receipts',
        title: 'Keep receipts',
        say: 'Keep every receipt for food and taxis. You will need them for the airline compensation claim.',
      },
    ],
  },
  flight_delayed: {
    title: 'Flight heavily delayed',
    urgency: ({ hoursToBooking, atAirport }) => (atAirport && hoursToBooking <= 6 ? 'P1' : 'P2'),
    options: (ctx) => [
      { id: 'wait-or-rebook', title: 'Wait or rebook', say: 'If the new departure time is confirmed and you still make your connections, stay on the flight. If it keeps slipping, ask the airline to move you to the next departure.' },
      { id: 'protect-bookings', title: 'Protect the bookings at the other end', say: ctx.affected.length ? `We will warn ${ctx.affected[0].summary} about the late arrival.` : 'We will check what at your destination depends on this flight.' },
      { id: 'receipts', title: 'Keep receipts', say: 'Keep receipts for meals while you wait; long delays usually qualify for compensation.' },
    ],
  },
  missed_connection: {
    title: 'Missed connection',
    urgency: ({ disruptedIsFlight }) => (disruptedIsFlight ? 'P1' : 'P2'),
    options: (ctx) => [
      { id: 'rebook', title: 'Rebook the missed leg', say: 'Go to the transfer desk and ask to be moved to the next departure. If the delay was the airline\'s fault, they must rebook you at no cost.' },
      { id: 'taxi', title: 'Take a taxi and expense it', say: 'If it was a transfer or a car you missed, take a taxi and keep the receipt; do not wait for the transfer company.' },
      { id: 'protect-bookings', title: 'Protect what comes next', say: ctx.affected.length ? `We will warn ${ctx.affected[0].summary}.` : 'We will check your next bookings.' },
    ],
  },
  hotel_no_reservation: {
    title: 'Hotel has no reservation or is overbooked',
    urgency: ({ atHotel }) => (atHotel ? 'P1' : 'P2'),
    options: (ctx) => [
      { id: 'show-confirmation', title: 'Show the confirmation', say: `Give the front desk the booking reference${ctx.booking?.ref ? `, ${ctx.booking.ref}` : ''}, and ask them to check with their reservations team, not just the front desk system.` },
      { id: 'walk', title: 'Ask the hotel to walk you', say: 'If they cannot honour it, ask them to "walk" you: book an equal or better hotel nearby at their cost, and pay for the taxi there.' },
      { id: 'we-book', title: 'We book another hotel', say: 'If they refuse, the travel desk books the nearest suitable hotel tonight and claims the refund later. You do not have to sort out the money now.' },
    ],
  },
  lost_passport: {
    title: 'Lost or stolen passport',
    urgency: () => 'P1',
    options: () => [
      { id: 'safe', title: 'Stay safe and with the group', say: 'First, stay with the group or somewhere safe.' },
      { id: 'police', title: 'Police report', say: 'File a police report at the nearest station and keep a copy; the embassy will ask for it.' },
      { id: 'embassy', title: 'Emergency travel document', say: 'Book an appointment at the Indian embassy or consulate for an emergency certificate. Take a passport photo, the police report and a copy of the passport if you have one.' },
      { id: 'hold', title: 'We hold your onward bookings', say: 'We will hold your onward travel until the document is issued, because you may not be able to fly or change cities before then.' },
    ],
  },
  medical: {
    title: 'Medical emergency',
    urgency: () => 'P1',
    options: (ctx) => [
      { id: 'emergency', title: 'Call emergency services first', say: ctx.emergency ? `If anyone is in danger, hang up and call ${ctx.emergency.text} in ${ctx.emergency.country} now.` : 'If anyone is in danger, hang up and call the local emergency number now.' },
      { id: 'hospital', title: 'Stay together', say: 'Keep one person from the group with the traveller and note the name of the hospital.' },
      { id: 'insurance', title: 'Insurance', say: 'The travel desk will call the insurance emergency line and open a claim for you.' },
    ],
  },
  transfer_no_show: {
    title: 'Transfer or driver did not show up',
    urgency: ({ hoursToNextFlight }) => (hoursToNextFlight !== null && hoursToNextFlight <= 4 ? 'P1' : 'P2'),
    options: () => [
      { id: 'taxi', title: 'Take a taxi now', say: 'Do not wait. Take a licensed taxi and keep the receipt; the travel desk will reimburse it and chase the transfer company.' },
      { id: 'call-supplier', title: 'We chase the supplier', say: 'We will call the transfer company and ask for a refund.' },
    ],
  },
  other: {
    title: 'Other travel problem',
    urgency: ({ hoursToBooking }) => (hoursToBooking !== null && hoursToBooking <= 6 ? 'P2' : 'P3'),
    options: () => [
      { id: 'agent', title: 'A human agent follows up', say: 'I will write this up for the duty agent, who will call you back.' },
    ],
  },
};

// Where is the traveller now? The place of the last booking that has started, else the
// departure city of the first booking.
export function currentPlace(trip, now) {
  const started = trip.bookings.filter((b) => b.start && b.start <= now).sort((a, b) => b.start - a.start)[0];
  if (started) {
    if (started.category === 'transport' && started.end > now) return `travelling: ${started.summary}`;
    return started.location || started.to || started.summary;
  }
  const first = [...trip.bookings].filter((b) => b.start).sort((a, b) => a.start - b.start)[0];
  return first ? first.from || first.location || 'home' : 'unknown';
}

function pickDisruptedBooking(trip, incident, now) {
  const upcoming = (pred) =>
    trip.bookings.filter((b) => b.start && b.end >= now && pred(b)).sort((a, b) => a.start - b.start)[0] || null;
  const isFlight = (b) => /flight/i.test(b.type);
  switch (incident) {
    case 'flight_cancelled':
    case 'flight_delayed':
    case 'missed_connection':
      return upcoming(isFlight) || upcoming((b) => b.category === 'transport');
    case 'hotel_no_reservation': {
      const current = trip.bookings.find((b) => b.category === 'stay' && b.start && b.start - 6 * HOUR <= now && b.end >= now);
      return current || upcoming((b) => b.category === 'stay');
    }
    case 'transfer_no_show':
      return upcoming((b) => b.category === 'transport' && !isFlight(b));
    default:
      return upcoming(() => true);
  }
}

export function emergencyFor(place) {
  return EMERGENCY.find((e) => e.match.test(place || '')) || null;
}

export function assess({ trip, incident = 'other', bookingKey = null, now = new Date() }) {
  const kind = PLAYBOOKS[incident] ? incident : 'other';
  const booking = (bookingKey && trip.bookings.find((b) => b.key === bookingKey)) || pickDisruptedBooking(trip, kind, now);

  // Bookings that a delay to `booking` could knock over: anything starting in the 36 hours after it.
  const from = booking?.start || now;
  const affected = trip.bookings
    .filter((b) => b !== booking && b.start && b.start >= from && b.start - from <= 36 * HOUR)
    .sort((a, b) => a.start - b.start);

  const place = currentPlace(trip, now);
  const emergency = emergencyFor(place) || emergencyFor(booking?.from) || emergencyFor(booking?.location);
  const nextFlight = trip.bookings.filter((b) => /flight/i.test(b.type) && b.start && b.start >= now).sort((a, b) => a.start - b.start)[0];

  const facts = {
    hoursToBooking: booking ? hoursBetween(now, booking.start) : null,
    hoursToNextFlight: nextFlight ? hoursBetween(now, nextFlight.start) : null,
    atAirport: !!booking && booking.category === 'transport' && hoursBetween(now, booking.start) <= 4 && hoursBetween(now, booking.start) >= -2,
    atHotel: !!booking && booking.category === 'stay' && booking.start - 2 * HOUR <= now,
    disruptedIsFlight: !!booking && /flight/i.test(booking.type),
  };
  const travellers = trip.travellers.length || 1;
  const ctx = { trip, booking, affected, emergency, travellers, ...facts };
  const playbook = PLAYBOOKS[kind];

  // Other problems on the trip in the next 3 days, from the TripDesk clash engine (for the ticket).
  const horizon = now.getTime() + 72 * HOUR;
  const relatedProblems = detectClashes(trip.bookings, { now })
    .filter((p) => p.severity !== 'low')
    .filter((p) => p.keys.length === 0 || p.keys.some((k) => {
      const b = trip.bookings.find((x) => x.key === k);
      return b?.start && b.start <= horizon && b.end >= now;
    }))
    .map((p) => p.message);

  return {
    incident: kind,
    title: playbook.title,
    urgency: playbook.urgency(ctx),
    place,
    booking: booking ? describe(booking, now) : null,
    affected: affected.map((b) => describe(b, now)),
    options: playbook.options(ctx),
    contacts: contacts(trip, booking, affected, emergency),
    emergency: emergency ? `${emergency.country}: ${emergency.text}` : null,
    relatedProblems,
  };
}

export function describe(b, now) {
  return {
    key: b.key,
    summary: b.summary,
    type: b.type,
    ref: b.ref || null,
    from: b.from || null,
    to: b.to || null,
    start: b.start ? fmt(b.start) : null,
    end: b.end ? fmt(b.end) : null,
    hoursUntilStart: b.start ? hoursBetween(now, b.start) : null,
    payment: b.payment || null,
    phone: b.phone || null,
    notes: b.notes || null,
  };
}

function contacts(trip, booking, affected, emergency) {
  const list = [];
  if (booking?.contact || booking?.phone) {
    list.push({ who: `${booking.summary}${booking.contact ? ` (${booking.contact})` : ''}`, phone: booking.phone || null });
  }
  for (const b of affected) if (b.phone) list.push({ who: `${b.summary}${b.contact ? ` (${b.contact})` : ''}`, phone: b.phone });
  const lead = trip.travellers.find((t) => /lead/i.test(t.role));
  if (lead) list.push({ who: `Trip lead: ${lead.name}`, phone: null });
  list.push({ who: 'TripDesk duty agent (human), through this hotline: say "agent" or press 0', phone: null });
  if (emergency) list.push({ who: `Emergency services in ${emergency.country}`, phone: emergency.text });
  return list;
}

// Upcoming bookings for a short trip overview.
export function upcoming(trip, now, limit = 3) {
  return trip.bookings
    .filter((b) => b.start && b.end >= now)
    .sort((a, b) => a.start - b.start)
    .slice(0, limit)
    .map((b) => describe(b, now));
}
