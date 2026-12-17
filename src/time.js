// Times are kept as minutes since midnight. The API mixes "14:30" and "5:20pm".

export function toMinutes(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;

  const text = String(value);
  const match = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(text) ?? /\b(\d{1,2})()\s*(am|pm)\b/i.exec(text);
  if (!match) return null;

  const [, hours, minutes, period] = match;
  return to24Hour(Number(hours), period) * 60 + Number(minutes || 0);
}

function to24Hour(hours, period) {
  if (!period) return hours;
  return (hours % 12) + (period.toLowerCase() === 'pm' ? 12 : 0);
}

export function formatMinutes(minutes) {
  if (minutes === null || minutes === undefined) return '--:--';
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mins = String(Math.floor(minutes % 60)).padStart(2, '0');
  return `${hours}:${mins}`;
}
