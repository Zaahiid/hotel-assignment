import { setTimeout as sleep } from 'node:timers/promises';

const REQUEST_TIMEOUT_MS = 10_000;
const EVENTS_PAGE_SIZE = 50;

export class HotelApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'HotelApiError';
    this.status = status;
    this.body = body;
  }

  // No status: the request timed out or the connection dropped.
  get isRetryable() {
    return this.status === undefined || this.status === 429 || this.status >= 500;
  }
}

// Reads are retried. Writes only on 429, because after a timeout or a 500
// the action may already have happened.
export class HotelApi {
  #baseUrl;
  #apiKey;
  #gapMs;
  #nextSlotAt = 0;
  #onHotelTime;

  constructor({ baseUrl, apiKey, requestsPerSecond, onHotelTime }) {
    this.#baseUrl = baseUrl.replace(/\/$/, '');
    this.#apiKey = apiKey;
    this.#gapMs = 1000 / requestsPerSecond;
    this.#onHotelTime = onHotelTime;
  }

  get(path) {
    return this.#request('GET', path);
  }

  getStatus() {
    return this.get('/status');
  }

  async getRooms() {
    return listFrom(await this.get('/rooms'), 'rooms');
  }

  async getBookings() {
    const first = await this.get('/bookings');
    const bookings = listFrom(first, 'bookings');
    for (let page = 2; page <= (first?.pages ?? 1); page++) {
      bookings.push(...listFrom(await this.get(`/bookings?page=${page}`), 'bookings'));
    }
    return bookings;
  }

  async getEvents(after) {
    const body = await this.get(`/events?after=${encodeURIComponent(after)}`);
    const events = listFrom(body, 'events');
    const next = body?.next ?? events.at(-1)?.event_id ?? after;
    return { events, next, hasMore: events.length >= EVENTS_PAGE_SIZE };
  }

  assign(bookingId, room) {
    return this.#request('POST', '/assign', { booking_id: bookingId, room });
  }

  clean(room) {
    return this.#request('POST', '/clean', { room });
  }

  repair(room) {
    return this.#request('POST', '/repair', { room });
  }

  reply({ messageId, text, topics, escalate }) {
    return this.#request('POST', '/reply', { message_id: messageId, text, topics, escalate });
  }

  async #request(method, path, body) {
    const maxAttempts = method === 'GET' ? 4 : 3;

    for (let attempt = 1; ; attempt++) {
      await this.#waitForSlot();
      try {
        return await this.#send(method, path, body);
      } catch (error) {
        const retryable = method === 'GET' ? error.isRetryable : error.status === 429;
        if (!retryable || attempt === maxAttempts) throw error;
        await sleep(250 * 2 ** attempt);
      }
    }
  }

  // Reserve the slot before awaiting, so parallel calls stay spaced out.
  async #waitForSlot() {
    const now = Date.now();
    const slot = Math.max(now, this.#nextSlotAt);
    this.#nextSlotAt = slot + this.#gapMs;
    if (slot > now) await sleep(slot - now);
  }

  async #send(method, path, body) {
    let response;
    let text;
    try {
      response = await fetch(this.#baseUrl + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (cause) {
      throw new HotelApiError(`${method} ${path} got no answer: ${cause.message}`);
    }

    const data = parseJson(text);
    if (data?.hotel_time) this.#onHotelTime?.(data.hotel_time);

    if (!response.ok) {
      throw new HotelApiError(`${method} ${path} returned ${response.status}`, {
        status: response.status,
        body: data ?? text,
      });
    }
    return data;
  }
}

function listFrom(body, key) {
  if (Array.isArray(body)) return body;
  return body?.[key] ?? [];
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
