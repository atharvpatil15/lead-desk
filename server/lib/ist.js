const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// IST has a fixed offset. Use consecutive IST midnights even on a UTC host.
export function istDay(now, daysFromToday = 0) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS + daysFromToday * DAY_MS);
  const ymd = shifted.toISOString().slice(0, 10);
  const start = new Date(`${ymd}T00:00:00+05:30`);
  const end = new Date(start.getTime() + DAY_MS);
  return { ymd, start, end };
}
