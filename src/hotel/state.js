import { toMinutes } from '../time.js';
import { CLEANING_DURATION, GUEST_PATIENCE, floorOf, roomTypeOf } from './rules.js';

// [API name, our name, converter]
const BOOKING_FIELDS = [
  ['guest', 'guest'],
  ['room_type', 'roomType'],
  ['children', 'children', Number],
  ['step_free', 'stepFree', Boolean],
  ['nights', 'nights', Number],
  ['status', 'status'],
  ['room', 'room', (value) => (value === null || value === undefined ? null : Number(value))],
  ['comment', 'comment', (value) => value ?? ''],
  ['arrival_time', 'arrivalTime', toMinutes],
  ['checkout_due', 'checkoutDue', toMinutes],
];

function readBookingFields(raw) {
  const fields = {};
  for (const [apiName, name, convert = (value) => value] of BOOKING_FIELDS) {
    if (apiName in raw) fields[name] = convert(raw[apiName]);
  }
  return fields;
}

// Events are the truth for bookings and messages, GET /rooms for the rooms.
export class HotelState {
  now = null;
  eventCursor = 0;
  dayFinished = false;
  seenEvents = new Set();
  bookings = new Map();
  rooms = new Map();
  messages = new Map();
  dirtySince = new Map();
  cleaningSent = new Map();
  brokenRooms = new Map();
  repairInProgress = null;
  notices = [];

  booking(id) {
    return this.bookings.get(String(id));
  }

  room(id) {
    return this.rooms.get(Number(id));
  }

  message(id) {
    return this.messages.get(String(id));
  }

  // false if the event was already applied
  applyEvent(event) {
    if (this.seenEvents.has(event.event_id)) return false;
    this.seenEvents.add(event.event_id);

    const data = event.data ?? {};
    const at = toMinutes(event.occurred_at) ?? this.now;

    switch (event.type) {
      case 'booking.created':
        this.#upsertBooking(data);
        break;
      case 'booking.changed':
        this.#upsertBooking({ ...(data.changes ?? data), booking_id: data.booking_id });
        break;
      case 'booking.cancelled':
        this.#ensureBooking(data.booking_id).cancelled = true;
        break;
      case 'guest.arrived': {
        const booking = this.#ensureBooking(data.booking_id);
        booking.arrived = true;
        booking.arrivedAt = at;
        break;
      }
      case 'guest.checked_out': {
        const booking = this.#ensureBooking(data.booking_id);
        booking.checkedOut = true;
        booking.room = null;
        if (data.room !== undefined) this.dirtySince.set(Number(data.room), at);
        break;
      }
      case 'message.received':
        this.messages.set(String(data.message_id), {
          id: data.message_id,
          bookingId: data.booking_id,
          text: data.text ?? '',
          receivedAt: at,
        });
        break;
      case 'cleaning.finished':
        this.cleaningSent.delete(Number(data.room));
        this.dirtySince.delete(Number(data.room));
        break;
      case 'repair.finished':
        this.brokenRooms.delete(Number(data.room));
        if (this.repairInProgress?.room === Number(data.room)) this.repairInProgress = null;
        break;
      case 'notice':
        this.notices.push({ text: data.text, receivedAt: at });
        break;
    }
    return true;
  }

  // The report can be an hour old: only use it for bookings we don't know yet.
  addReportedBooking(raw) {
    const known = this.booking(raw.booking_id);
    if (known && known.roomType !== null) return null;

    const liveRoom = known ? known.room : null;
    const booking = this.#upsertBooking(raw);
    if (liveRoom !== null) booking.room = liveRoom;
    if (booking.room !== null) booking.arrived = true;
    return booking;
  }

  updateRooms(rawRooms) {
    for (const raw of rawRooms) {
      const id = Number(raw.room);
      const room = {
        id,
        apiId: raw.room,
        floor: raw.floor ?? floorOf(id),
        type: raw.type ?? roomTypeOf(id),
        occupiedBy: raw.occupied_by ?? null,
        clean: Boolean(raw.clean),
        cleanerInside: Boolean(raw.cleaner_inside),
      };
      this.rooms.set(id, room);

      if (room.clean) {
        this.dirtySince.delete(id);
        this.cleaningSent.delete(id);
      } else if (!room.occupiedBy && !this.dirtySince.has(id)) {
        this.dirtySince.set(id, this.now);
      }

      const occupant = room.occupiedBy === null ? null : this.bookingByOccupant(room.occupiedBy);
      if (occupant) {
        occupant.room = id;
        occupant.arrived = true;
        occupant.pendingRoom = null;
      }
    }
  }

  // occupied_by may hold the booking id or the guest's name.
  bookingByOccupant(occupiedBy) {
    const byId = this.booking(occupiedBy);
    if (byId) return byId;
    for (const booking of this.bookings.values()) {
      if (booking.guest === occupiedBy && !booking.checkedOut) return booking;
    }
    return null;
  }

  placeGuest(booking, room) {
    const previous = booking.room === null ? null : this.room(booking.room);
    if (previous) {
      previous.occupiedBy = null;
      previous.clean = false;
    }
    booking.room = room.id;
    booking.pendingRoom = null;
    room.occupiedBy = booking.id;
  }

  waitingGuests() {
    return [...this.bookings.values()].filter(
      (booking) =>
        booking.arrived &&
        booking.room === null &&
        !booking.checkedOut &&
        !booking.cancelled &&
        this.now - booking.arrivedAt <= GUEST_PATIENCE,
    );
  }

  upcomingArrivals(withinMinutes) {
    return [...this.bookings.values()].filter(
      (booking) =>
        !booking.arrived &&
        !booking.cancelled &&
        booking.arrivalTime !== null &&
        booking.arrivalTime - this.now <= withinMinutes,
    );
  }

  occupiedRooms() {
    return [...this.rooms.values()].filter((room) => room.occupiedBy !== null);
  }

  dirtyRooms() {
    return [...this.rooms.values()].filter(
      (room) =>
        !room.clean && room.occupiedBy === null && !room.cleanerInside && !this.cleaningSent.has(room.id),
    );
  }

  // Time limit in case we miss cleaning.finished.
  busyCleaners() {
    const busy = new Set();
    for (const room of this.rooms.values()) {
      if (room.cleanerInside) busy.add(room.id);
    }
    for (const [roomId, sentAt] of this.cleaningSent) {
      if (this.now - sentAt < CLEANING_DURATION * 2) busy.add(roomId);
    }
    return busy.size;
  }

  unansweredMessages() {
    return [...this.messages.values()].filter((message) => !message.repliedAt && !message.replyFailed);
  }

  reportBroken(roomId, { unsafe, messageId }) {
    const existing = this.brokenRooms.get(roomId);
    if (existing) {
      existing.unsafe ||= unsafe;
      return;
    }
    this.brokenRooms.set(roomId, { reportedAt: this.now, unsafe, messageId, repairSentAt: null });
  }

  startRepair(roomId) {
    this.repairInProgress = { room: roomId, sentAt: this.now };
    const broken = this.brokenRooms.get(roomId);
    if (broken) broken.repairSentAt = this.now;
  }

  #ensureBooking(id) {
    return this.booking(id) ?? this.#upsertBooking({ booking_id: id });
  }

  #upsertBooking(raw) {
    const key = String(raw.booking_id);
    const booking = this.bookings.get(key) ?? {
      id: raw.booking_id,
      guest: null,
      roomType: null,
      children: 0,
      stepFree: false,
      comment: '',
      room: null,
      arrivalTime: null,
      arrived: false,
      arrivedAt: null,
      checkedOut: false,
      cancelled: false,
      pendingRoom: null,
    };
    Object.assign(booking, readBookingFields(raw));
    this.bookings.set(key, booking);
    return booking;
  }

  toJSON() {
    return {
      now: this.now,
      eventCursor: this.eventCursor,
      seenEvents: [...this.seenEvents],
      bookings: [...this.bookings.values()],
      rooms: [...this.rooms.values()],
      messages: [...this.messages.values()],
      dirtySince: [...this.dirtySince],
      cleaningSent: [...this.cleaningSent],
      brokenRooms: [...this.brokenRooms],
      repairInProgress: this.repairInProgress,
      notices: this.notices,
    };
  }

  static fromJSON(data) {
    const state = new HotelState();
    state.now = data.now;
    state.eventCursor = data.eventCursor;
    state.seenEvents = new Set(data.seenEvents);
    state.bookings = new Map(data.bookings.map((booking) => [String(booking.id), booking]));
    state.rooms = new Map(data.rooms.map((room) => [room.id, room]));
    state.messages = new Map(data.messages.map((message) => [String(message.id), message]));
    state.dirtySince = new Map(data.dirtySince);
    state.cleaningSent = new Map(data.cleaningSent);
    state.brokenRooms = new Map(data.brokenRooms);
    state.repairInProgress = data.repairInProgress;
    state.notices = data.notices;
    return state;
  }
}
