import { setTimeout as sleep } from 'node:timers/promises';
import { log } from '../logger.js';
import { formatMinutes, toMinutes } from '../time.js';
import { chooseRoom, fits, hardestFirst, requirementsFor } from './allocation.js';
import { pickNextRepair, pickRoomsToClean } from './housekeeping.js';
import { buildReply, isUrgent } from './replies.js';
import { GUEST_PATIENCE } from './rules.js';

const STATUS_CHECK_EVERY_TICKS = 15;
const REREAD_EVERY_TICKS = 20;
const BOOKINGS_REFRESH_MINUTES = 60;
const RETRY_LATER_MINUTES = 5;

// After this, a guest takes any suitable room even if it misses their comment wish.
const WAIT_FOR_WISH_MINUTES = GUEST_PATIENCE - 10;

// Each tick works from the current state, so failed calls and restarts are picked up next tick.
export class HotelManager {
  #api;
  #state;
  #assistant;
  #overrides;
  #store;
  #tickMs;
  #stopping = false;
  #ticks = 0;
  #bookingsRefreshedAt = null;
  #retryAfter = new Map();
  #warned = new Set();
  #rereading = new Set();

  constructor({ api, state, assistant, overrides, store, tickMs }) {
    this.#api = api;
    this.#state = state;
    this.#assistant = assistant;
    this.#overrides = overrides;
    this.#store = store;
    this.#tickMs = tickMs;
  }

  stop() {
    this.#stopping = true;
  }

  async run() {
    log.info('Hotel status', await this.#api.getStatus());
    await this.#refreshBookings();
    this.#restartUnfinishedReading();

    while (!this.#stopping && !this.#state.dayFinished) {
      const startedAt = Date.now();
      try {
        await this.#tick();
      } catch (error) {
        // 410 Gone: the day is over.
        if (error.status === 410) this.#state.dayFinished = true;
        else log.error(`Tick failed: ${error.message}`);
      }
      await sleep(Math.max(0, this.#tickMs - (Date.now() - startedAt)));
    }

    this.#store.save(this.#state);
    log.info(this.#state.dayFinished ? 'The hotel day has finished.' : 'Stopped.');
  }

  async #tick() {
    this.#ticks++;
    await this.#pullEvents();
    this.#state.updateRooms(await this.#api.getRooms());

    if (this.#ticks % STATUS_CHECK_EVERY_TICKS === 0) await this.#checkStatus();
    if (this.#state.now - this.#bookingsRefreshedAt >= BOOKINGS_REFRESH_MINUTES) await this.#refreshBookings();

    let overrides = this.#overrides.load();
    const { unblockAt } = overrides;
    if (unblockAt && this.#state.now >= toMinutes(unblockAt)) {
      overrides = this.#overrides.liftBlocks();
      log.alert(`It is past ${unblockAt}: blocked rooms are back in use.`);
    }

    if (this.#ticks % REREAD_EVERY_TICKS === 0) this.#rereadGuessedComments();

    if (!overrides.paused) {
      await this.#moveGuestsOutOfBlockedRooms();
      await this.#assignWaitingGuests();
      await this.#answerMessages();
      await this.#sendRepair();
      await this.#sendCleaners(overrides);
    }

    this.#store.save(this.#state);
  }

  async #pullEvents() {
    let hasMore = true;
    while (hasMore) {
      const cursor = this.#state.eventCursor;
      const page = await this.#api.getEvents(cursor);
      for (const event of page.events) {
        if (this.#state.applyEvent(event)) this.#react(event);
      }
      this.#state.eventCursor = page.next;
      hasMore = page.hasMore && page.next !== cursor;
    }
  }

  #react(event) {
    const data = event.data ?? {};
    log.info(`Event ${event.type}`, data);

    switch (event.type) {
      case 'booking.created':
      case 'booking.changed':
        this.#readComment(this.#state.booking(data.booking_id));
        break;
      case 'guest.arrived': {
        const booking = this.#state.booking(data.booking_id);
        if (booking.roomType === null) this.#bookingsRefreshedAt = -Infinity;
        this.#readComment(booking);
        break;
      }
      case 'message.received':
        this.#triageMessage(this.#state.message(data.message_id));
        break;
      case 'notice':
        this.#handleNotice(data.text).catch((error) => log.error(`Notice handling failed: ${error.message}`));
        break;
    }
  }

  async #refreshBookings() {
    const bookings = await this.#api.getBookings();
    this.#bookingsRefreshedAt = this.#state.now;
    for (const raw of bookings) {
      const added = this.#state.addReportedBooking(raw);
      if (added) this.#readComment(added);
    }
  }

  async #checkStatus() {
    const status = await this.#api.getStatus();
    if (status?.finished === true) this.#state.dayFinished = true;
  }

  // Runs in the background; the tick uses the result once it is in.
  // A second reading keeps the first answer in use until the new one arrives.
  #readComment(booking, { again = false } = {}) {
    if (!booking || (!again && booking.comment === booking.commentRead)) return;

    const comment = booking.comment;
    booking.commentRead = comment;
    if (!comment.trim()) {
      booking.needs = null;
      return;
    }

    if (!again) booking.needs = undefined;
    this.#rereading.add(booking.id);
    this.#assistant.readComment(booking).then((needs) => {
      this.#rereading.delete(booking.id);
      if (booking.comment !== comment) return;
      booking.needs = needs;
      log.info(`Comment on ${booking.id}: ${needs.reason}`, { comment, needs });
    });
  }

  // Gemini was down when these were read, so try again before the guest arrives.
  #rereadGuessedComments() {
    if (!this.#assistant.available) return;
    for (const booking of this.#state.bookings.values()) {
      const guessed = booking.needs?.byKeywords && booking.room === null && !booking.cancelled;
      if (guessed && !this.#rereading.has(booking.id)) this.#readComment(booking, { again: true });
    }
  }

  #triageMessage(message) {
    if (!message || message.triage) return;

    const booking = this.#state.booking(message.bookingId);
    this.#assistant.triageMessage(message, booking).then((triage) => {
      message.triage = triage;
      const roomId = booking?.room;
      if (triage.needsRepair && roomId !== null && roomId !== undefined) {
        this.#state.reportBroken(roomId, { unsafe: triage.someoneCouldGetHurt, messageId: message.id });
        log.info(`Room ${roomId} needs a repair`, { message: message.text });
      }
    });
  }

  // Readings that were in flight when the program stopped.
  #restartUnfinishedReading() {
    for (const booking of this.#state.bookings.values()) {
      if (booking.needs === undefined) {
        booking.commentRead = undefined;
        this.#readComment(booking);
      }
    }
    for (const message of this.#state.unansweredMessages()) this.#triageMessage(message);
  }

  async #handleNotice(text) {
    log.alert(`NOTICE: ${text}`);

    const plan = await this.#assistant.readNotice(text, this.#noticeContext());
    const overrides = this.#overrides.applyNoticePlan(plan);
    for (const roomId of plan.repairRooms) {
      this.#state.reportBroken(roomId, { unsafe: false, messageId: null });
    }

    log.alert(`Notice plan: ${plan.summary}`, {
      deadline: plan.deadline,
      blockedRooms: overrides.blockedRooms,
      blockedFloors: overrides.blockedFloors,
      cleanFirst: overrides.cleanFirst,
      repairRooms: plan.repairRooms,
      unblockAt: overrides.unblockAt,
      cleaners: overrides.cleaners,
    });
    for (const step of plan.manualSteps) log.alert(`To do by hand: ${step}`);
  }

  #noticeContext() {
    return {
      hotel_time: formatMinutes(this.#state.now),
      current_settings: this.#overrides.current,
      rooms: [...this.#state.rooms.values()].map((room) => ({
        room: room.id,
        floor: room.floor,
        type: room.type,
        guest: room.occupiedBy,
        clean: room.clean,
      })),
    };
  }

  #readyRooms() {
    return [...this.#state.rooms.values()].filter(
      (room) =>
        room.clean &&
        room.occupiedBy === null &&
        !room.cleanerInside &&
        !this.#overrides.isBlocked(room) &&
        !this.#state.brokenRooms.has(room.id),
    );
  }

  async #assignWaitingGuests() {
    const waiting = this.#state.waitingGuests().filter((booking) => booking.needs !== undefined);

    for (const booking of hardestFirst(waiting, this.#readyRooms())) {
      const waitedFor = this.#state.now - booking.arrivedAt;
      const strict = waitedFor < WAIT_FOR_WISH_MINUTES && this.#matchingRoomBeingPrepared(booking);

      const room = chooseRoom(booking, this.#readyRooms(), { strict });
      if (!room) {
        const reason = strict ? 'waiting for a matching room to be cleaned' : 'no suitable room ready';
        this.#warnOnce(`no-room:${booking.id}:${strict}`, `${describe(booking)}: ${reason}`);
        continue;
      }
      await this.#assign(booking, room, 'arrived');
    }
  }

  #matchingRoomBeingPrepared(booking) {
    const requirements = requirementsFor(booking);
    return [...this.#state.rooms.values()].some(
      (room) =>
        !room.clean &&
        room.occupiedBy === null &&
        !this.#overrides.isBlocked(room) &&
        !this.#state.brokenRooms.has(room.id) &&
        fits(room, requirements),
    );
  }

  // Guests are only ever moved because a notice took their room out of service.
  async #moveGuestsOutOfBlockedRooms() {
    for (const room of this.#state.occupiedRooms()) {
      if (!this.#overrides.isBlocked(room)) continue;

      const booking = this.#state.bookingByOccupant(room.occupiedBy);
      if (!booking) {
        this.#warnOnce(`unknown-occupant:${room.id}`, `Room ${room.id} must be emptied but its guest is unknown`);
        continue;
      }

      const target = chooseRoom(booking, this.#readyRooms());
      if (!target) {
        this.#warnOnce(`no-move:${booking.id}`, `No free room to move ${describe(booking)} out of ${room.id}`);
        continue;
      }
      await this.#assign(booking, target, `moved from ${room.id}, which is out of service`);
    }
  }

  async #assign(booking, room, reason) {
    try {
      await this.#api.assign(booking.id, room.apiId);
      this.#state.placeGuest(booking, room);
      log.info(`Room ${room.id} -> ${describe(booking)} (${reason})`);
    } catch (error) {
      if (error.isRetryable) {
        booking.pendingRoom = room.id;
        log.warn(`Assigning room ${room.id} to ${booking.id} failed, will check and retry: ${error.message}`);
      } else {
        booking.rejectedRooms = [...(booking.rejectedRooms ?? []), room.id];
        log.error(`The hotel refused room ${room.id} for ${booking.id}: ${error.message}`, { body: error.body });
      }
    }
  }

  async #answerMessages() {
    const ready = this.#state
      .unansweredMessages()
      .filter((message) => message.triage)
      .sort((a, b) => Number(isUrgent(b.triage)) - Number(isUrgent(a.triage)) || a.receivedAt - b.receivedAt);

    for (const message of ready) {
      const reply = buildReply(message.triage);
      try {
        await this.#api.reply({ messageId: message.id, ...reply });
        message.repliedAt = this.#state.now;
        log.info(`Replied to message ${message.id}`, { topics: reply.topics, escalate: reply.escalate });
      } catch (error) {
        if (error.isRetryable) {
          log.warn(`Reply to message ${message.id} failed, will retry: ${error.message}`);
        } else if (error.status === 409) {
          // An earlier attempt that timed out went through.
          message.repliedAt = this.#state.now;
          log.info(`Message ${message.id} was already answered`);
        } else {
          message.replyFailed = true;
          log.error(`The hotel refused the reply to message ${message.id}: ${error.message}`, { body: error.body });
        }
      }
    }
  }

  async #sendRepair() {
    const roomId = pickNextRepair(this.#state, { canRepair: (id) => !this.#isWaitingToRetry(`repair:${id}`) });
    if (roomId === null) return;

    try {
      await this.#api.repair(this.#state.room(roomId)?.apiId ?? roomId);
      this.#state.startRepair(roomId);
      log.info(`Repair person sent to room ${roomId}`);
    } catch (error) {
      this.#retryLater(`repair:${roomId}`, error);
      log.warn(`Repair request for room ${roomId} failed: ${error.message}`, { body: error.body });
    }
  }

  async #sendCleaners({ cleaners, cleanFirst }) {
    const rooms = pickRoomsToClean(this.#state, {
      freeCleaners: cleaners - this.#state.busyCleaners(),
      canClean: (room) => this.#overrides.mayClean(room) && !this.#isWaitingToRetry(`clean:${room.id}`),
      cleanFirst,
    });

    for (const room of rooms) {
      try {
        await this.#api.clean(room.apiId);
        this.#state.cleaningSent.set(room.id, this.#state.now);
        log.info(`Cleaner sent to room ${room.id}`);
      } catch (error) {
        this.#retryLater(`clean:${room.id}`, error);
        log.warn(`Cleaning request for room ${room.id} failed: ${error.message}`, { body: error.body });
      }
    }
  }

  // The hotel sometimes says when to come back, e.g. "The repair person is busy until 15:36."
  #retryLater(key, error) {
    const until = toMinutes(/until (\d{1,2}:\d{2})/.exec(error.body?.error ?? '')?.[1]);
    this.#retryAfter.set(key, until ?? this.#state.now + RETRY_LATER_MINUTES);
  }

  #isWaitingToRetry(key) {
    return (this.#retryAfter.get(key) ?? -Infinity) > this.#state.now;
  }

  #warnOnce(key, message) {
    if (this.#warned.has(key)) return;
    this.#warned.add(key);
    log.warn(message);
  }
}

function describe(booking) {
  const details = [booking.roomType, booking.stepFree ? 'step-free' : null].filter(Boolean).join(', ');
  return `${booking.guest ?? 'guest'} (${booking.id}, ${details})`;
}
