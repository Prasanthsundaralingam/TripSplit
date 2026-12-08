/**
 * Pure IANA timezone wall-clock <-> UTC ISO-8601 conversion helpers.
 * Isolated in its own module so client chunks never hit stale HMR exports.
 */

function wallPartsInTz(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (t: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === t)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Convert a wall-clock date (`YYYY-MM-DD`) and time (`HH:MM`) in `timeZone`
 * into an exact UTC ISO-8601 timestamp (`...Z`).
 */
export function zonedDateTimeToIso(
  dateStr: string,
  timeStr: string,
  timeZone = 'Asia/Kolkata',
): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '12:00').split(':').map(Number);
  const targetWallUtc = Date.UTC(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);

  let guess = targetWallUtc;
  for (let i = 0; i < 2; i++) {
    const w = wallPartsInTz(guess, timeZone);
    const wallAsUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, 0);
    const offset = wallAsUtc - guess;
    guess = targetWallUtc - offset;
  }
  return new Date(guess).toISOString();
}

/**
 * Format an ISO-8601 instant into `{ date: 'YYYY-MM-DD', time: 'HH:MM', prettyTime: '9:00 AM' }`
 * in the trip's IANA timezone.
 */
export function isoToZonedDateTime(
  iso: string,
  timeZone = 'Asia/Kolkata',
): { date: string; time: string; prettyTime: string } {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return { date: iso.slice(0, 10), time: '12:00', prettyTime: '' };
  }
  const w = wallPartsInTz(ms, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${w.year}-${pad(w.month)}-${pad(w.day)}`;
  const time = `${pad(w.hour)}:${pad(w.minute)}`;
  const prettyTime = new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
  return { date, time, prettyTime };
}
