// Manual control during a run: npm run ctl -- <command> [arguments]

import path from 'node:path';
import { config } from '../src/config.js';
import { Overrides } from '../src/hotel/overrides.js';
import { HotelApi } from '../src/hotelApi.js';

const USAGE = `Commands:
  status | rooms | bookings | events [after]       show what the hotel system reports
  assign <bookingId> <room>                        give a booking a room (moves a staying guest)
  clean <room> | repair <room>                     send a cleaner or the repair person
  reply <messageId> <escalate yes|no> <topic,topic> <text...>
  pause | resume                                   stop or restart automatic actions
  block-room <room> | unblock-room <room>          take a room out of service or back
  block-floor <floor> | unblock-floor <floor>
  clean-first <room>                               clean this room before any other
  unblock-all                                      lift every block now
  cleaners <count>                                 how many cleaners are working
  settings                                         show the current settings`;

const api = new HotelApi({ baseUrl: config.hotelApiUrl, apiKey: config.hotelApiKey, requestsPerSecond: 1 });
const overrides = new Overrides(path.join(config.dataDir, 'overrides.json'));

const id = (value) => (/^\d+$/.test(value) ? Number(value) : value);
const add = (list, item) => [...new Set([...list, item])];
const remove = (list, item) => list.filter((existing) => existing !== item);
const changeSettings = (change) => overrides.update((current) => ({ ...current, ...change(current) }));

const commands = {
  status: () => api.getStatus(),
  rooms: async () => console.table(await api.getRooms()),
  bookings: async () => console.table(await api.getBookings()),
  events: async (after = '0') => (await api.getEvents(id(after))).events,

  assign: (bookingId, room) => api.assign(id(bookingId), id(room)),
  clean: (room) => api.clean(id(room)),
  repair: (room) => api.repair(id(room)),
  reply: (messageId, escalate, topics, ...words) =>
    api.reply({ messageId: id(messageId), escalate: escalate === 'yes', topics: topics.split(','), text: words.join(' ') }),

  pause: () => changeSettings(() => ({ paused: true })),
  resume: () => changeSettings(() => ({ paused: false })),
  'block-room': (room) => changeSettings((s) => ({ blockedRooms: add(s.blockedRooms, Number(room)) })),
  'unblock-room': (room) => changeSettings((s) => ({ blockedRooms: remove(s.blockedRooms, Number(room)) })),
  'block-floor': (floor) => changeSettings((s) => ({ blockedFloors: add(s.blockedFloors, Number(floor)) })),
  'unblock-floor': (floor) => changeSettings((s) => ({ blockedFloors: remove(s.blockedFloors, Number(floor)) })),
  'clean-first': (room) => changeSettings((s) => ({ cleanFirst: add(s.cleanFirst, Number(room)) })),
  'unblock-all': () => overrides.liftBlocks(),
  cleaners: (count) => changeSettings(() => ({ cleaners: Number(count) })),
  settings: () => overrides.load(),
};

const [name, ...args] = process.argv.slice(2);
const command = commands[name];
if (!command) {
  console.log(USAGE);
  process.exit(name ? 1 : 0);
}

try {
  const result = await command(...args);
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message, error.body ?? '');
  process.exit(1);
}
