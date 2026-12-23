// Trip store: loads trips (TripDesk booking format) from JSON and answers the lookups the
// voice agent needs: by booking reference, by caller ID, and by traveller name.
import { readFileSync } from 'node:fs';
import { parseBooking } from './booking.js';
import { canonical, digitsOf, samePhone } from './spoken.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

export function parseTrip(raw) {
  return {
    key: raw.key,
    summary: raw.summary,
    info: raw.lines || [],
    travellers: (raw.travellers || []).map((t) => ({ name: t.name, role: t.role || '', phone: t.phone || '' })),
    bookings: (raw.bookings || []).map((b) =>
      parseBooking({ key: b.key, summary: b.summary, descriptionText: (b.lines || []).join('\n') }),
    ),
  };
}

export class TripStore {
  constructor(rawTrips, { demoCallerPhone = '' } = {}) {
    this.trips = rawTrips.map(parseTrip);
    // For a live demo: treat the presenter's real phone as the first trip's lead traveller,
    // so caller ID recognition works without committing a real number to the repo.
    if (demoCallerPhone && this.trips[0]?.travellers[0]) {
      this.trips[0].travellers[0].phone = demoCallerPhone;
    }
  }

  static fromFile(path, options) {
    const json = JSON.parse(readFileSync(path, 'utf8'));
    return new TripStore(json.trips || [], options);
  }

  getTrip(key) {
    return this.trips.find((t) => t.key.toUpperCase() === String(key || '').toUpperCase()) || null;
  }

  getBooking(trip, key) {
    return trip?.bookings.find((b) => b.key.toUpperCase() === String(key || '').toUpperCase()) || null;
  }

  // Returns { matches: [{ trip, booking }], exact: boolean }.
  // Matches booking refs (EK 567, MBS-88213), booking issue keys (TRIP-3) and trip keys (TRIP-1).
  findByReference(spoken) {
    const said = canonical(spoken);
    if (said.length < 3) return { matches: [], exact: false };
    const exact = [];
    for (const trip of this.trips) {
      if (canonical(trip.key) === said) exact.push({ trip, booking: null });
      for (const b of trip.bookings) {
        const keys = [b.ref, b.key].filter(Boolean).map(canonical);
        if (keys.includes(said)) exact.push({ trip, booking: b });
      }
    }
    if (exact.length) return { matches: exact, exact: true };

    // Looser: the reference appears inside what was said ("flight EK567 please"), or only the
    // digits were caught ("five six seven"). The agent must confirm these with the caller.
    const loose = [];
    const saidDigits = digitsOf(spoken);
    for (const trip of this.trips) {
      for (const b of trip.bookings) {
        if (!b.ref) continue;
        const ref = canonical(b.ref);
        const refDigits = digitsOf(b.ref);
        if ((ref.length >= 4 && said.includes(ref)) || (refDigits.length >= 3 && saidDigits === refDigits)) {
          loose.push({ trip, booking: b });
        }
      }
    }
    return { matches: loose, exact: false };
  }

  findByPhone(phone) {
    for (const trip of this.trips) {
      const traveller = trip.travellers.find((t) => samePhone(t.phone, phone));
      if (traveller) return { trip, traveller };
    }
    return null;
  }

  // Fuzzy: "Priya", "priya sharma", "Mrs Sharma" all match "Priya Sharma".
  matchTraveller(trip, name) {
    const said = norm(name).split(' ').filter((w) => w.length >= 3 && !['mrs', 'mr', 'miss', 'this', 'the'].includes(w));
    if (!said.length) return null;
    return (
      trip.travellers.find((t) => {
        const parts = norm(t.name).split(' ');
        return said.some((w) => parts.includes(w));
      }) || null
    );
  }
}
