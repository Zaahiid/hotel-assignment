function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

function number(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return value;
}

export const config = {
  hotelApiUrl: process.env.HOTEL_API_URL || 'https://ai-interview.azzurrohotels.com/api/hotel/v1',
  hotelApiKey: required('HOTEL_API_KEY'),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  requestsPerSecond: number('REQUESTS_PER_SECOND', 4),
  tickMs: number('TICK_MS', 1000),
  aiTimeoutMs: number('AI_TIMEOUT_MS', 12000),
  dataDir: 'data',
  logDir: 'logs',
};
