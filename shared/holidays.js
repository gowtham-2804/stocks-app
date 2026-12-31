/**
 * Exchange holiday calendars — hard-coded, keyless, no network.
 *
 * Sources (checked 2026-12-31):
 *   • India (NSE/BSE) — NSE circulars 172/2025 + 72260/2026 (2026) and
 *     173/2026 + 179/2026 (2027), BSE notice 20261222-8.
 *   • US (NYSE/Nasdaq) — NYSE "Holidays & Trading Hours".
 *   • UK (LSE) — London Stock Exchange business-days calendar.
 *
 * Only *weekday* closures and half days are listed: weekend dates are already
 * closed by `SESSION_DEFS[...].days`. Exchanges can add a holiday at short
 * notice (India did in January 2026), so this is a best-effort calendar and the
 * UI says so.
 */

/** Years the calendar below covers. Outside these, sessions fall back to weekends only. */
export const COVERED_YEARS = [2026, 2027];

/** Full-day closures, keyed by market then year: [{ date: 'YYYY-MM-DD', name }]. */
export const HOLIDAYS = {
  india: {
    2026: [
      { date: '2026-01-15', name: 'Municipal Corporation Election (Maharashtra)' },
      { date: '2026-01-26', name: 'Republic Day' },
      { date: '2026-03-03', name: 'Holi' },
      { date: '2026-03-26', name: 'Shri Ram Navami' },
      { date: '2026-03-31', name: 'Shri Mahavir Jayanti' },
      { date: '2026-04-03', name: 'Good Friday' },
      { date: '2026-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti' },
      { date: '2026-05-01', name: 'Maharashtra Day' },
      { date: '2026-05-28', name: 'Bakri Id' },
      { date: '2026-06-26', name: 'Muharram' },
      { date: '2026-09-14', name: 'Ganesh Chaturthi' },
      { date: '2026-10-02', name: 'Mahatma Gandhi Jayanti' },
      { date: '2026-10-20', name: 'Dussehra' },
      { date: '2026-11-10', name: 'Diwali-Balipratipada' },
      { date: '2026-11-24', name: 'Prakash Gurpurb Sri Guru Nanak Dev' },
      { date: '2026-12-25', name: 'Christmas' },
    ],
    2027: [
      { date: '2027-01-26', name: 'Republic Day' },
      { date: '2027-03-10', name: 'Id-Ul-Fitr (Ramadan Eid)' },
      { date: '2027-03-22', name: 'Holi' },
      { date: '2027-03-26', name: 'Good Friday' },
      { date: '2027-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti' },
      { date: '2027-04-15', name: 'Shri Ram Navami' },
      { date: '2027-04-19', name: 'Shri Mahavir Jayanti' },
      { date: '2027-05-17', name: 'Bakri Id' },
      { date: '2027-06-16', name: 'Muharram' },
      { date: '2027-10-29', name: 'Diwali Laxmi Pujan' },
    ],
  },
  us: {
    2026: [
      { date: '2026-01-01', name: "New Year's Day" },
      { date: '2026-01-19', name: 'Martin Luther King, Jr. Day' },
      { date: '2026-02-16', name: "Washington's Birthday" },
      { date: '2026-04-03', name: 'Good Friday' },
      { date: '2026-05-25', name: 'Memorial Day' },
      { date: '2026-06-19', name: 'Juneteenth' },
      { date: '2026-07-03', name: 'Independence Day (observed)' },
      { date: '2026-09-07', name: 'Labor Day' },
      { date: '2026-11-26', name: 'Thanksgiving Day' },
      { date: '2026-12-25', name: 'Christmas Day' },
    ],
    2027: [
      { date: '2027-01-01', name: "New Year's Day" },
      { date: '2027-01-18', name: 'Martin Luther King, Jr. Day' },
      { date: '2027-02-15', name: "Washington's Birthday" },
      { date: '2027-03-26', name: 'Good Friday' },
      { date: '2027-05-31', name: 'Memorial Day' },
      { date: '2027-06-18', name: 'Juneteenth (observed)' },
      { date: '2027-07-05', name: 'Independence Day (observed)' },
      { date: '2027-09-06', name: 'Labor Day' },
      { date: '2027-11-25', name: 'Thanksgiving Day' },
      { date: '2027-12-24', name: 'Christmas Day (observed)' },
    ],
  },
  uk: {
    2026: [
      { date: '2026-01-01', name: "New Year's Day" },
      { date: '2026-04-03', name: 'Good Friday' },
      { date: '2026-04-06', name: 'Easter Monday' },
      { date: '2026-05-04', name: 'Early May Bank Holiday' },
      { date: '2026-05-25', name: 'Spring Bank Holiday' },
      { date: '2026-08-31', name: 'Summer Bank Holiday' },
      { date: '2026-12-25', name: 'Christmas Day' },
      { date: '2026-12-28', name: 'Boxing Day (substitute)' },
    ],
    2027: [
      { date: '2027-01-01', name: "New Year's Day" },
      { date: '2027-03-26', name: 'Good Friday' },
      { date: '2027-03-29', name: 'Easter Monday' },
      { date: '2027-05-03', name: 'Early May Bank Holiday' },
      { date: '2027-05-31', name: 'Spring Bank Holiday' },
      { date: '2027-08-30', name: 'Summer Bank Holiday' },
      { date: '2027-12-27', name: 'Christmas Day (substitute)' },
      { date: '2027-12-28', name: 'Boxing Day (substitute)' },
    ],
  },
};

/** Half days (early closes), keyed by market then 'YYYY-MM-DD': { close: 'HH:MM', name }. */
export const HALF_DAYS = {
  india: {},
  us: {
    '2026-11-27': { close: '13:00', name: 'Day after Thanksgiving' },
    '2026-12-24': { close: '13:00', name: 'Christmas Eve' },
    '2027-11-26': { close: '13:00', name: 'Day after Thanksgiving' },
  },
  uk: {
    '2026-12-24': { close: '12:30', name: 'Christmas Eve' },
    '2026-12-31': { close: '12:30', name: "New Year's Eve" },
    '2027-12-24': { close: '12:30', name: 'Christmas Eve' },
    '2027-12-31': { close: '12:30', name: "New Year's Eve" },
  },
};

/** Calendar year covered by the hard-coded lists? */
export function coversYear(year) {
  return COVERED_YEARS.includes(Number(year));
}

/** Local calendar date of `date` in `tz` as 'YYYY-MM-DD' (en-CA sorts as ISO). */
export function localDateStr(date, tz = 'UTC') {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return null;
  }
}

/** Add `days` to a 'YYYY-MM-DD' string, returning the same format. */
export function addDays(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  if (![y, m, d].every((n) => Number.isFinite(n))) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  return dt.toISOString().slice(0, 10);
}

/** Full-day holiday for `market` on local date `dateStr`, or null. */
export function holidayFor(market, dateStr) {
  const key = String(market || '').toLowerCase();
  const year = Number(String(dateStr || '').slice(0, 4));
  const list = HOLIDAYS[key]?.[year];
  if (!Array.isArray(list)) return null;
  return list.find((h) => h.date === dateStr) || null;
}

/** Half-day early close for `market` on local date `dateStr`, or null. */
export function halfDayFor(market, dateStr) {
  const key = String(market || '').toLowerCase();
  const entry = HALF_DAYS[key]?.[dateStr];
  if (!entry) return null;
  return { date: dateStr, close: entry.close, name: entry.name };
}

/** Human summary of the next closure on or after `dateStr` (used by the UI/tests). */
export function nextHoliday(market, dateStr) {
  const key = String(market || '').toLowerCase();
  const start = String(dateStr || '');
  const years = [...new Set([Number(start.slice(0, 4)), Number(start.slice(0, 4)) + 1])];
  const all = [];
  for (const y of years) for (const h of HOLIDAYS[key]?.[y] || []) all.push(h);
  return all.filter((h) => h.date >= start).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || null;
}