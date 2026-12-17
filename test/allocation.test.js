import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseRoom, hardestFirst } from '../src/hotel/allocation.js';
import { floorOf, roomTypeOf } from '../src/hotel/rules.js';

const room = (id) => ({ id, apiId: id, floor: floorOf(id), type: roomTypeOf(id) });
const booking = (fields = {}) => ({ id: 'B1', roomType: 'single', stepFree: false, needs: null, arrivedAt: 0, ...fields });
const chosen = (b, ids) => chooseRoom(b, ids.map(room))?.id ?? null;

test('room numbers give floor and type', () => {
  assert.equal(floorOf(304), 3);
  assert.equal(roomTypeOf(201), 'single');
  assert.equal(roomTypeOf(304), 'double');
  assert.equal(roomTypeOf(105), 'family');
});

test('gives the smallest room that fits', () => {
  assert.equal(chosen(booking({ roomType: 'double' }), [205, 203, 202]), 203);
});

test('never gives a smaller room than booked', () => {
  assert.equal(chosen(booking({ roomType: 'family' }), [201, 203]), null);
});

test('step-free guests only go to floor 1', () => {
  assert.equal(chosen(booking({ stepFree: true }), [201, 301]), null);
  assert.equal(chosen(booking({ stepFree: true }), [201, 101]), 101);
});

test('keeps floor 1 free when another floor works', () => {
  assert.equal(chosen(booking(), [101, 201]), 201);
});

test('a comment can ask for a bigger room or step-free access', () => {
  const needs = { minRoomType: 'family', stepFree: true, floors: [] };
  assert.equal(chosen(booking({ needs }), [103, 205, 105]), 105);
});

test('a floor wish is followed, but gives way when nothing else is free', () => {
  const needs = { minRoomType: null, stepFree: false, floors: [4] };
  assert.equal(chosen(booking({ needs }), [201, 401]), 401);
  assert.equal(chosen(booking({ needs }), [201]), 201);
});

test('in strict mode a comment wish is never dropped', () => {
  const needs = { minRoomType: 'double', stepFree: false, floors: [] };
  assert.equal(chooseRoom(booking({ needs }), [room(201)], { strict: true }), null);
  assert.equal(chooseRoom(booking({ needs }), [room(201)]).id, 201);
});

test('step-free access from a comment is never dropped', () => {
  const needs = { minRoomType: null, stepFree: true, floors: [] };
  assert.equal(chosen(booking({ needs }), [201, 301]), null);
});

test('retries the room from a failed attempt so the guest is not moved', () => {
  assert.equal(chosen(booking({ pendingRoom: 302 }), [201, 302]), 302);
});

test('skips rooms the hotel refused for this booking', () => {
  assert.equal(chosen(booking({ rejectedRooms: [201] }), [201, 202]), 202);
});

test('places the hardest guest first', () => {
  const easy = booking({ id: 'easy', arrivedAt: 0 });
  const hard = booking({ id: 'hard', stepFree: true, arrivedAt: 5 });
  const order = hardestFirst([easy, hard], [room(101), room(201)]);
  assert.deepEqual(
    order.map((b) => b.id),
    ['hard', 'easy'],
  );
});
