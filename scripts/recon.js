// Records raw API responses during a practice day without acting on them: npm run recon

import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../src/config.js';
import { HotelApi } from '../src/hotelApi.js';

const dir = path.join('recon', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(dir, { recursive: true });

const api = new HotelApi({ baseUrl: config.hotelApiUrl, apiKey: config.hotelApiKey, requestsPerSecond: 2 });

function record(name, data) {
  fs.appendFileSync(path.join(dir, `${name}.jsonl`), JSON.stringify({ at: new Date().toISOString(), data }) + '\n');
}

async function capture(name, request) {
  try {
    const data = await request();
    record(name, data);
    return data;
  } catch (error) {
    record(`${name}-errors`, { message: error.message, status: error.status, body: error.body });
    console.log(`${name}: ${error.message}`);
    return null;
  }
}

console.log(`Recording to ${dir}. Press Ctrl+C to stop.`);

let cursor = 0;
for (let round = 0; ; round++) {
  const body = await capture('events', () => api.get(`/events?after=${cursor}`));
  const events = Array.isArray(body) ? body : (body?.events ?? []);
  for (const event of events) console.log(event.occurred_at, event.type, JSON.stringify(event.data));
  cursor = body?.next ?? events.at(-1)?.event_id ?? cursor;

  if (round % 5 === 0) {
    await capture('rooms', () => api.get('/rooms'));
    await capture('status', () => api.get('/status'));
  }
  if (round % 30 === 0) await capture('bookings', () => api.get('/bookings'));

  await sleep(2000);
}
