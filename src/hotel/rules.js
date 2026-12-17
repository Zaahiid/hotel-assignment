// Rules from the assignment. Durations are in hotel minutes.

export const ROOM_TYPES = ['single', 'double', 'family'];

export const CLEANERS = 2;
export const CLEANING_DEADLINE = 4 * 60;
export const CLEANING_DURATION = 30;

export const REPAIR_DEADLINE = 2 * 60;
export const REPAIR_DURATION = 45;

export const REPLY_DEADLINE = 2 * 60;
export const URGENT_REPLY_DEADLINE = 30;

export const GUEST_PATIENCE = 30;
export const STEP_FREE_FLOOR = 1;

export const REPLY_TOPICS = [
  'room_problem',
  'noise',
  'late_arrival',
  'early_checkin',
  'refund',
  'lost_property',
  'safety',
  'question',
];

// Room 304: floor 3. Last digit 1-2 single, 3-4 double, 5 family.
export function floorOf(roomNumber) {
  return Math.floor(Number(roomNumber) / 100);
}

export function roomTypeOf(roomNumber) {
  const lastDigit = Number(roomNumber) % 10;
  if (lastDigit <= 2) return 'single';
  if (lastDigit <= 4) return 'double';
  return 'family';
}

export function sizeOf(roomType) {
  const size = ROOM_TYPES.indexOf(roomType);
  return size === -1 ? 0 : size;
}
