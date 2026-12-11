// Date helpers. Cycle deadlines are stored as plain 'YYYY-MM-DD' strings (easy to
// edit in the admin screen); moments like interview times are Firestore Timestamps.
// Everything displays in the school's time zone.

export const TZ = 'America/New_York';

export function toDate(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (typeof v.toDate === 'function') return v.toDate();
  if (typeof v === 'object' && 'seconds' in v) return new Date(v.seconds * 1000);
  // Date-only strings mean that calendar day in Massachusetts: anchor at noon UTC
  // so the day never shifts when shown in Eastern time.
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T12:00:00Z`);
  return new Date(v);
}

export function fmtDate(v) {
  const d = toDate(v);
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ }) : '';
}

export function fmtDateTime(v) {
  const d = toDate(v);
  return d ? d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ,
  }) : '';
}

/** Whole days from `now` until the END of date v (negative when overdue). */
export function daysUntil(v, now = new Date()) {
  const d = toDate(v);
  if (!d) return null;
  const end = typeof v === 'string' ? new Date(`${v}T23:59:59-05:00`) : d;
  return Math.ceil((end - now) / 864e5);
}

/** 'YYYY-MM-DD' for a Date, in the school's time zone. */
export function isoDay(d = new Date()) {
  return d.toLocaleDateString('en-CA', { timeZone: TZ });
}

export function addDays(isoOrDate, n) {
  const d = toDate(isoOrDate);
  return isoDay(new Date(d.getTime() + n * 864e5));
}

/** Quiet hours for family email: 8 pm to 7 am Eastern. */
export function inQuietHours(now = new Date()) {
  const hour = Number(now.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }));
  return hour >= 20 || hour < 7;
}
