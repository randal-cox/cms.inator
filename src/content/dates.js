/* cms.inator: the one way a date in an entry is read. Date.parse takes "15 January" for a day in 2001, and a time with no zone for the
   zone of whichever computer is asking, so an entry could go public years early, or hours. Runs anywhere. */
const DATE = /^(\d{4}-\d\d-\d\d)(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)?)?$/;

/**
 * 2026-12-24, 2026-12-24T09:30, 2026-12-24 09:30:15.5Z, or 2026-12-24T09:30+02:00, in milliseconds. With no zone, it's UTC.
 * Anything else, and a day no calendar has, is null: what it means can't be told, so nothing may go public by it.
 */
export function readDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.getTime();
  const m = DATE.exec(typeof v === 'string' ? v.trim() : ''); if (!m) return null;
  const [, day, h = '00', min = '00', s = '00', part = '', zone = 'Z'] = m, start = Date.parse(`${day}T00:00:00Z`);
  // Some engines read 30 February as 2 March.
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== day) return null;
  return Date.parse(`${day}T${h}:${min}:${s}.${part.slice(0, 3).padEnd(3, '0')}${zone}`);
}

/** When an event is past: the day after. Null if it has no day. */
export const overAt = at => (at === null ? null : at + 86_400_000);
