import fs from 'node:fs';
import path from 'node:path';
import { log } from '../logger.js';
import { CLEANERS } from './rules.js';

// cleanFirst rooms are cleaned before anything else, even when blocked.
// unblockAt ("HH:MM") lifts all blocks.
const DEFAULTS = {
  paused: false,
  cleaners: CLEANERS,
  blockedRooms: [],
  blockedFloors: [],
  cleanFirst: [],
  unblockAt: null,
};

// Re-read every tick, so edits and `npm run ctl` apply without a restart.
export class Overrides {
  #file;
  #current = { ...DEFAULTS };

  constructor(file) {
    this.#file = file;
  }

  get current() {
    return this.#current;
  }

  reset() {
    this.#write({ ...DEFAULTS });
  }

  load() {
    try {
      this.#current = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.#file, 'utf8')) };
    } catch (error) {
      if (error.code !== 'ENOENT') log.warn(`Ignoring ${this.#file}: ${error.message}`);
    }
    return this.#current;
  }

  update(change) {
    this.#write(change(this.load()));
    return this.#current;
  }

  isBlocked(room) {
    return this.#current.blockedRooms.includes(room.id) || this.#current.blockedFloors.includes(room.floor);
  }

  mayClean(room) {
    return !this.isBlocked(room) || this.#current.cleanFirst.includes(room.id);
  }

  applyNoticePlan(plan) {
    return this.update((current) => ({
      ...current,
      blockedRooms: withChanges(current.blockedRooms, plan.blockRooms, plan.unblockRooms),
      blockedFloors: withChanges(current.blockedFloors, plan.blockFloors, plan.unblockFloors),
      cleanFirst: withChanges(current.cleanFirst, plan.cleanRooms),
      cleaners: plan.cleaners ?? current.cleaners,
      unblockAt: plan.unblockAt || current.unblockAt,
    }));
  }

  liftBlocks() {
    return this.update((current) => ({
      ...current,
      blockedRooms: [],
      blockedFloors: [],
      cleanFirst: [],
      unblockAt: null,
    }));
  }

  #write(overrides) {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, JSON.stringify(overrides, null, 2) + '\n');
    this.#current = overrides;
  }
}

function withChanges(list, add = [], remove = []) {
  const result = new Set(list);
  for (const item of add) result.add(item);
  for (const item of remove) result.delete(item);
  return [...result].sort((a, b) => a - b);
}
