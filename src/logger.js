import fs from 'node:fs';
import path from 'node:path';
import { formatMinutes } from './time.js';

const COLORS = { info: '', warn: '\x1b[33m', error: '\x1b[31m', alert: '\x1b[1;35m' };
const RESET = '\x1b[0m';

let file = null;
let currentHotelTime = () => null;

export function setHotelClock(getMinutes) {
  currentHotelTime = getMinutes;
}

export function openLogFile(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `run-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`;
  file = fs.createWriteStream(path.join(dir, name), { flags: 'a' });
  return path.join(dir, name);
}

function write(level, message, details) {
  const hotelTime = formatMinutes(currentHotelTime());
  const suffix = details ? ` ${JSON.stringify(details)}` : '';
  const color = COLORS[level];
  console.log(`${color}[${hotelTime}] ${level.toUpperCase().padEnd(5)} ${message}${suffix}${color ? RESET : ''}`);

  file?.write(
    JSON.stringify({ at: new Date().toISOString(), hotelTime, level, message, ...details }) + '\n',
  );
}

export const log = {
  info: (message, details) => write('info', message, details),
  warn: (message, details) => write('warn', message, details),
  error: (message, details) => write('error', message, details),
  alert(message, details) {
    process.stdout.write('\x07');
    write('alert', message, details);
  },
};
