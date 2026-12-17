import path from 'node:path';
import { GeminiClient } from './ai/gemini.js';
import { Assistant } from './ai/assistant.js';
import { config } from './config.js';
import { HotelManager } from './hotel/manager.js';
import { Overrides } from './hotel/overrides.js';
import { HotelState } from './hotel/state.js';
import { StateStore } from './hotel/store.js';
import { HotelApi } from './hotelApi.js';
import { log, openLogFile, setHotelClock } from './logger.js';
import { toMinutes } from './time.js';

const resume = process.argv.includes('--resume');

const logFile = openLogFile(config.logDir);
const store = new StateStore(config.dataDir);
const overrides = new Overrides(path.join(config.dataDir, 'overrides.json'));

let state = resume ? store.load() : null;
if (resume && !state) log.warn('No saved state found, starting fresh.');
if (!state) {
  state = new HotelState();
  overrides.reset();
}
setHotelClock(() => state.now);

const api = new HotelApi({
  baseUrl: config.hotelApiUrl,
  apiKey: config.hotelApiKey,
  requestsPerSecond: config.requestsPerSecond,
  onHotelTime: (time) => {
    state.now = toMinutes(time) ?? state.now;
  },
});

const gemini = config.geminiApiKey
  ? new GeminiClient({ apiKey: config.geminiApiKey, model: config.geminiModel })
  : null;

const manager = new HotelManager({
  api,
  state,
  assistant: new Assistant({ gemini, timeoutMs: config.aiTimeoutMs }),
  overrides,
  store,
  tickMs: config.tickMs,
});

process.once('SIGINT', () => {
  log.info('Stopping after the current tick (press Ctrl+C again to force).');
  manager.stop();
  process.once('SIGINT', () => process.exit(1));
});

log.info(`Starting${resume ? ' from saved state' : ''}`, {
  ai: gemini ? gemini.model : 'off (keyword rules)',
  log: logFile,
});

await manager.run();
