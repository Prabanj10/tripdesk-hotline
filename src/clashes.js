// Copied unchanged from the TripDesk Forge app (src/clashes.js), same author, MIT.
// The hotline uses it to list other problems on the trip in the ticket for the human agent.
// Itinerary problem detection. Pure functions over parsed bookings.
import { fmt } from './booking.js';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const RANK = { high: 0, medium: 1, low: 2 };

const label = (b) => `${b.key} (${b.summary})`;
const startOfDay = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const minutes = (ms) => Math.round(ms / 60000);

export function detectClashes(bookings, { now = new Date(), minConnectionMinutes = 90 } = {}) {
  const problems = [];
  const add = (severity, kind, keys, message, fix) => problems.push({ severity, kind, keys, message, fix });

  for (const b of bookings) {
    if (!b.start) add('medium', 'missing-dates', [b.key], `${label(b)} has no start date.`, 'Add a "Start: YYYY-MM-DD HH:MM" line to its description.');
  }

  const dated = bookings.filter((b) => b.start && b.end).sort((a, b) => a.start - b.start);

  // 1. Overlaps: two hotels on the same night, or two things you can't do at once.
  for (let i = 0; i < dated.length; i++) {
    for (let j = i + 1; j < dated.length; j++) {
      const a = dated[i];
      const b = dated[j];
      if (!(a.start < b.end && b.start < a.end)) continue;
      if (a.category === 'stay' && b.category === 'stay') {
        add('high', 'double-booked-stay', [a.key, b.key], `Two places to stay overlap: ${label(a)} and ${label(b)}.`, 'Cancel one stay or shift its dates.');
      } else if (a.category !== 'stay' && b.category !== 'stay') {
        add('high', 'overlap', [a.key, b.key], `${label(a)} (${fmt(a.start)}–${fmt(a.end)}) overlaps ${label(b)} (${fmt(b.start)}–${fmt(b.end)}).`, 'Move one of them, or split the group between them.');
      }
    }
  }

  // 2. Tight connections between consecutive transport legs.
  const legs = dated.filter((b) => b.category === 'transport');
  for (let i = 0; i + 1 < legs.length; i++) {
    const gap = legs[i + 1].start - legs[i].end;
    if (gap >= 0 && gap < minConnectionMinutes * 60000) {
      add('medium', 'tight-connection', [legs[i].key, legs[i + 1].key], `Only ${minutes(gap)} min between ${label(legs[i])} and ${label(legs[i + 1])}.`, `Leave at least ${minConnectionMinutes} min; for flights, plan to reach the airport 3 hours early.`);
    }
  }

  // 3. Activities before arrival or after the final departure.
  if (legs.length) {
    const arrival = legs[0];
    const departure = legs[legs.length - 1];
    for (const b of dated.filter((x) => x.category === 'activity')) {
      if (b.start < arrival.end) add('high', 'before-arrival', [b.key, arrival.key], `${label(b)} starts ${fmt(b.start)}, before the group arrives (${fmt(arrival.end)}).`, 'Move the activity later or book an earlier arrival.');
      if (legs.length > 1 && b.end > departure.start) add('high', 'after-departure', [b.key, departure.key], `${label(b)} ends ${fmt(b.end)}, after departure (${fmt(departure.start)}).`, 'Move the activity earlier.');
    }
  }

  // 4. Nights with nowhere to sleep (an overnight journey counts as covered).
  if (dated.length) {
    const first = startOfDay(dated[0].start);
    const last = startOfDay(dated.reduce((m, b) => (b.end > m ? b.end : m), dated[0].end));
    const stays = dated.filter((b) => b.category === 'stay');
    for (let night = first; night < last; night += DAY) {
      const midnight = night + DAY;
      const covered =
        stays.some((s) => startOfDay(s.start) <= night && startOfDay(s.end) > night) ||
        legs.some((t) => t.start.getTime() < midnight && t.end.getTime() > midnight);
      if (!covered) {
        add('medium', 'no-stay', [], `Nothing booked for the night of ${fmt(new Date(night)).slice(0, 10)}.`, 'Book accommodation or an overnight journey for that night, or extend a nearby stay.');
      }
    }
  }

  // 5. Unpaid bookings, urgent when they are close.
  for (const b of bookings) {
    if (!/pending|unpaid|due|not paid/i.test(b.payment)) continue;
    const soon = b.start && b.start - now < 7 * DAY;
    add(soon ? 'high' : 'low', 'unpaid', [b.key], `${label(b)} is not paid yet (${b.payment}).`, soon ? 'Pay or confirm today: it starts within a week.' : 'Set a payment reminder.');
  }

  return problems.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

export function nextBooking(bookings, now = new Date()) {
  const upcoming = bookings.filter((b) => b.start && b.end > now).sort((a, b) => a.start - b.start);
  if (!upcoming.length) return null;
  const b = upcoming[0];
  return { ...b, hoursUntilStart: Math.round(((b.start - now) / HOUR) * 10) / 10 };
}

export function summarize(problems) {
  const count = (s) => problems.filter((p) => p.severity === s).length;
  return { total: problems.length, high: count('high'), medium: count('medium'), low: count('low') };
}
