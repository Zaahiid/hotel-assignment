import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickRoomsToClean } from '../src/hotel/housekeeping.js';
import { HotelState } from '../src/hotel/state.js';
import { toMinutes } from '../src/time.js';

function hotelAt(time) {
  const state = new HotelState();
  state.now = toMinutes(time);
  return state;
}

const event = (id, type, data, time = '10:00') => ({ event_id: id, type, occurred_at: time, data });

test('reads hotel times in several formats', () => {
  assert.equal(toMinutes('06:00'), 360);
  assert.equal(toMinutes('14:30:15'), 870);
  assert.equal(toMinutes('2026-12-17T14:30:00Z'), 870);
  assert.equal(toMinutes('5:20pm'), 17 * 60 + 20);
  assert.equal(toMinutes('11pm'), 23 * 60);
  assert.equal(toMinutes('12:15am'), 15);
  assert.equal(toMinutes('12:30 PM'), 12 * 60 + 30);
  assert.equal(toMinutes(undefined), null);
});

test('an arrived guest waits for a room until they run out of patience', () => {
  const state = hotelAt('10:10');
  state.applyEvent(event(1, 'booking.created', { booking_id: 7, guest: 'Ana', room_type: 'double' }));
  state.applyEvent(event(2, 'guest.arrived', { booking_id: 7 }, '10:00'));
  assert.equal(state.waitingGuests().length, 1);

  state.now = toMinutes('10:31');
  assert.equal(state.waitingGuests().length, 0);
});

test('the same event is only applied once', () => {
  const state = hotelAt('10:00');
  assert.equal(state.applyEvent(event(1, 'notice', { text: 'hello' })), true);
  assert.equal(state.applyEvent(event(1, 'notice', { text: 'hello' })), false);
  assert.equal(state.notices.length, 1);
});

test('the live room list tells us where a guest is', () => {
  const state = hotelAt('10:00');
  state.applyEvent(event(1, 'booking.created', { booking_id: 7, guest: 'Ana', room_type: 'double' }));
  state.updateRooms([{ room: 203, floor: 2, type: 'double', occupied_by: 7, clean: true, cleaner_inside: false }]);
  assert.equal(state.booking(7).room, 203);
});

test('cleaners go first to rooms a waiting guest could use', () => {
  const state = hotelAt('12:00');
  state.applyEvent(event(1, 'booking.created', { booking_id: 7, guest: 'Ana', room_type: 'family' }));
  state.applyEvent(event(2, 'guest.arrived', { booking_id: 7 }, '11:55'));
  state.updateRooms([
    { room: 201, floor: 2, type: 'single', occupied_by: null, clean: false, cleaner_inside: false },
    { room: 205, floor: 2, type: 'family', occupied_by: null, clean: false, cleaner_inside: false },
  ]);
  state.dirtySince.set(201, toMinutes('10:00'));
  state.dirtySince.set(205, toMinutes('11:00'));

  const rooms = pickRoomsToClean(state, { freeCleaners: 1, canClean: () => true });
  assert.deepEqual(
    rooms.map((room) => room.id),
    [205],
  );
});

test('rooms named in a notice are cleaned first', () => {
  const state = hotelAt('15:00');
  state.updateRooms([
    { room: 201, floor: 2, type: 'single', occupied_by: null, clean: false, cleaner_inside: false },
    { room: 204, floor: 2, type: 'double', occupied_by: null, clean: false, cleaner_inside: false },
  ]);
  state.dirtySince.set(201, toMinutes('12:00'));

  const rooms = pickRoomsToClean(state, { freeCleaners: 1, canClean: () => true, cleanFirst: [204] });
  assert.equal(rooms[0].id, 204);
});

test('state survives a save and load', () => {
  const state = hotelAt('10:00');
  state.applyEvent(event(1, 'booking.created', { booking_id: 7, guest: 'Ana', room_type: 'double' }));
  const restored = HotelState.fromJSON(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.booking(7).guest, 'Ana');
  assert.equal(restored.seenEvents.has(1), true);
});
