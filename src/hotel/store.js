import fs from 'node:fs';
import path from 'node:path';
import { log } from '../logger.js';
import { HotelState } from './state.js';

// Saved every tick so `npm run resume` can continue mid-day.
export class StateStore {
  #file;

  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.#file = path.join(dir, 'state.json');
  }

  save(state) {
    const temporary = `${this.#file}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(state));
      fs.renameSync(temporary, this.#file);
    } catch (error) {
      log.warn(`Could not save state: ${error.message}`);
    }
  }

  load() {
    if (!fs.existsSync(this.#file)) return null;
    return HotelState.fromJSON(JSON.parse(fs.readFileSync(this.#file, 'utf8')));
  }
}
