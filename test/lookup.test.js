import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spokenToCompact, canonical, samePhone, phoneTail } from '../src/spoken.js';
import { makeStore, PRIYA_PHONE } from './helpers.js';

test('spoken references become compact keys', () => {
  assert.equal(spokenToCompact('E K five six seven'), 'EK567');
  assert.equal(spokenToCompact('echo kilo 567'), 'EK567');
  assert.equal(spokenToCompact('EK 567'), 'EK567');
  assert.equal(spokenToCompact('M B S double eight two one three'), 'MBS88213');
  assert.equal(spokenToCompact('C P fifty-five twenty-one'), 'CP5521');
  assert.equal(spokenToCompact('H F L three three nine zero'), 'HFL3390');
  assert.equal(spokenToCompact('trip dash one'), 'TRIP1');
  assert.equal(spokenToCompact('five hundred sixty seven'), '567');
  assert.equal(spokenToCompact('S Q four two three.'), 'SQ423');
  assert.equal(spokenToCompact('x-ray yankee'), 'XY');
});

test('canonical form treats O/0 and I/1 alike', () => {
  assert.equal(canonical('H F L three three nine oh'), canonical('HFL-3390'));
  assert.equal(canonical('trip one'), canonical('TRIP-1'));
});

test('phone numbers compare on their last digits', () => {
  assert.ok(samePhone('+91 98450 00000', '+919845000000'));
  assert.ok(samePhone('09845000000', '+919845000000'));
  assert.ok(!samePhone('+919845000001', '+919845000000'));
  assert.ok(!samePhone('', '+919845000000'));
  assert.equal(phoneTail('+919845012345'), 'ending 2345');
});

test('store finds bookings by spoken reference', () => {
  const store = makeStore();
  const ek = store.findByReference('E K five six seven');
  assert.equal(ek.exact, true);
  assert.equal(ek.matches[0].trip.key, 'TRIP-1');
  assert.equal(ek.matches[0].booking.key, 'TRIP-2');

  const hotel = store.findByReference('M B S double eight two one three');
  assert.equal(hotel.matches[0].booking.summary, 'Hotel: Marina Bay Suites, Dubai');

  const trip = store.findByReference('trip twenty');
  assert.equal(trip.matches[0].trip.key, 'TRIP-20');
  assert.equal(trip.matches[0].booking, null);
});

test('store falls back to a partial match the agent must confirm', () => {
  const store = makeStore();
  const digitsOnly = store.findByReference('five six seven');
  assert.equal(digitsOnly.exact, false);
  assert.equal(digitsOnly.matches[0].booking.ref, 'EK 567');

  const inSentence = store.findByReference('my flight is EK567 please');
  assert.equal(inSentence.matches[0].booking.ref, 'EK 567');

  assert.equal(store.findByReference('Z Z nine nine nine nine').matches.length, 0);
  assert.equal(store.findByReference('a').matches.length, 0);
});

test('store recognises the caller ID and fuzzy names', () => {
  const store = makeStore();
  const hit = store.findByPhone(PRIYA_PHONE.replace(/\s/g, ''));
  assert.equal(hit.traveller.name, 'Priya Sharma');
  assert.equal(store.findByPhone('+15550001111'), null);

  const trip = store.getTrip('trip-1');
  assert.equal(store.matchTraveller(trip, 'priya').name, 'Priya Sharma');
  assert.equal(store.matchTraveller(trip, 'Mr Rao').name, 'Arjun Rao');
  assert.equal(store.matchTraveller(trip, 'Rahul Menon'), null);
  assert.equal(store.matchTraveller(trip, 'me'), null);
});
