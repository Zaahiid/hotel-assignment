import { STEP_FREE_FLOOR, sizeOf } from './rules.js';

export function requirementsFor(booking) {
  const needs = booking.needs ?? {};
  return {
    minSize: Math.max(sizeOf(booking.roomType), sizeOf(needs.minRoomType)),
    stepFree: Boolean(booking.stepFree || needs.stepFree),
    floors: needs.floors ?? [],
  };
}

export function fits(room, requirements) {
  if (sizeOf(room.type) < requirements.minSize) return false;
  if (requirements.stepFree && room.floor !== STEP_FREE_FLOOR) return false;
  if (requirements.floors.length > 0 && !requirements.floors.includes(room.floor)) return false;
  return true;
}

// Comment wishes (floor, bigger room) give way when nothing matches, unless strict.
// Booked size and step-free access never do.
export function chooseRoom(booking, readyRooms, { strict = false } = {}) {
  const requirements = requirementsFor(booking);
  const allowed = readyRooms.filter((room) => !booking.rejectedRooms?.includes(room.id));

  let candidates = allowed.filter((room) => fits(room, requirements));
  if (candidates.length === 0 && !strict) {
    const withoutWishes = { minSize: sizeOf(booking.roomType), stepFree: requirements.stepFree, floors: [] };
    candidates = allowed.filter((room) => fits(room, withoutWishes));
  }
  if (candidates.length === 0) return null;

  // Same room as a failed attempt, so a retry never turns into a move.
  const retry = candidates.find((room) => room.id === booking.pendingRoom);
  if (retry) return retry;

  return candidates.reduce((best, room) =>
    cost(room, requirements) < cost(best, requirements) ? room : best,
  );
}

// Prefer the smallest room, and keep floor 1 for guests who need it.
function cost(room, requirements) {
  const extraSize = sizeOf(room.type) - requirements.minSize;
  const usesGroundFloorNeedlessly = room.floor === STEP_FREE_FLOOR && !requirements.stepFree;
  return extraSize * 10 + (usesGroundFloorNeedlessly ? 3 : 0) + Number(room.id) / 10_000;
}

// Hardest to place first, so nobody takes the last room a step-free guest needs.
export function hardestFirst(bookings, readyRooms) {
  return bookings
    .map((booking) => ({
      booking,
      options: readyRooms.filter((room) => fits(room, requirementsFor(booking))).length,
    }))
    .sort((a, b) => a.options - b.options || a.booking.arrivedAt - b.booking.arrivedAt)
    .map(({ booking }) => booking);
}
