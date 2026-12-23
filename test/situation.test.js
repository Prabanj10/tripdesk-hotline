import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate } from '../src/booking.js';
import { assess, currentPlace, emergencyFor, INCIDENTS } from '../src/situation.js';
import { makeStore, DEMO_NOW } from './helpers.js';

const store = makeStore();
const offsite = store.getTrip('TRIP-1');
const singapore = store.getTrip('TRIP-20');

test('2 AM, flight cancelled at the gate: P1, the Dubai flight, hotel at risk', () => {
  const a = assess({ trip: offsite, incident: 'flight_cancelled', now: DEMO_NOW });
  assert.equal(a.urgency, 'P1');
  assert.equal(a.booking.key, 'TRIP-2');
  assert.equal(a.booking.ref, 'EK 567');
  assert.equal(a.booking.hoursUntilStart, 2.2);
  assert.deepEqual(a.affected.map((b) => b.key), ['TRIP-3', 'TRIP-4']);
  assert.deepEqual(a.options.map((o) => o.id), ['rebook', 'hotel-tonight', 'protect-bookings', 'receipts']);
  assert.match(a.options[0].say, /all 6 of you/);
  assert.match(a.options[2].say, /Marina Bay Suites/);
  assert.equal(a.emergency, 'India: 112 for any emergency');
  assert.ok(a.contacts.some((c) => c.phone === '+971 4 555 0142'), 'hotel number is a contact');
});

test('ticket context includes TripDesk clash checks for the next 3 days', () => {
  const a = assess({ trip: offsite, incident: 'flight_cancelled', now: DEMO_NOW });
  assert.ok(a.relatedProblems.some((p) => /overlaps/.test(p)), 'safari / dhow overlap');
  assert.ok(a.relatedProblems.some((p) => /not paid/.test(p)), 'unpaid safari');
  assert.ok(a.relatedProblems.some((p) => /night of/.test(p)), 'night with no hotel');
});

test('a cancellation two days out is P2, not P1', () => {
  const a = assess({ trip: offsite, incident: 'flight_cancelled', now: parseDate('2027-01-06 10:00') });
  assert.equal(a.urgency, 'P2');
});

test('hotel has no reservation while standing at the desk: P1 with the hotel ref', () => {
  const now = parseDate('2027-01-08 14:30');
  const a = assess({ trip: singapore, incident: 'hotel_no_reservation', now });
  assert.equal(a.urgency, 'P1');
  assert.equal(a.booking.key, 'TRIP-23');
  assert.match(a.options[0].say, /HFL-3390/);
  assert.equal(currentPlace(singapore, now), 'Singapore Harbourfront');
  assert.equal(a.emergency, 'Singapore: 999 for police, 995 for an ambulance');
});

test('medical in Dubai gives UAE emergency numbers first', () => {
  const a = assess({ trip: offsite, incident: 'medical', now: parseDate('2027-01-09 18:00') });
  assert.equal(a.urgency, 'P1');
  assert.equal(a.options[0].id, 'emergency');
  assert.match(a.options[0].say, /999 for police, 998 for an ambulance/);
});

test('lost passport is always P1 and holds onward travel', () => {
  const a = assess({ trip: offsite, incident: 'lost_passport', now: parseDate('2027-01-09 23:00') });
  assert.equal(a.urgency, 'P1');
  assert.ok(a.options.some((o) => o.id === 'hold'));
});

test('a named booking wins over the guess, and unknown incidents fall back to other', () => {
  const a = assess({ trip: offsite, incident: 'transfer_no_show', bookingKey: 'TRIP-9', now: parseDate('2027-01-12 20:50') });
  assert.equal(a.booking.key, 'TRIP-9');
  assert.equal(a.urgency, 'P1', 'flight in about an hour');
  const b = assess({ trip: offsite, incident: 'alien-abduction', now: DEMO_NOW });
  assert.equal(b.incident, 'other');
  assert.ok(INCIDENTS.includes(b.incident));
});

test('where the traveller is: in transit, at a place, or not left yet', () => {
  assert.equal(currentPlace(offsite, DEMO_NOW), 'Bengaluru (BLR)');
  assert.match(currentPlace(offsite, parseDate('2027-01-08 05:00')), /travelling: Flight BLR/);
  assert.equal(currentPlace(offsite, parseDate('2027-01-09 10:00')), 'Dubai Marina');
  assert.equal(emergencyFor('Atlantis'), null);
});
