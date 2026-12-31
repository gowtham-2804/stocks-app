/**
 * StockPilot AI — market session clock.
 *
 * Pure, timezone-aware, keyless: tells you whether each market is open right
 * now and how long until the next open/close, using the host's Intl timezone
 * database plus the hard-coded exchange calendars in `holidays.js`
 * (full-day closures and half days for 2026–2027; outside those years the
 * clock falls back to weekends only and says so via `calendarCovered`).
 */
import { holidayFor, halfDayFor, localDateStr, addDays, coversYear } from './holidays.js';

/** Regular trading sessions (local wall-clock times). */
export const SESSION_DEFS = {
  india: {
    key: 'india',
    label: 'NSE/BSE',
    tz: 'Asia/Kolkata',
    tzLabel: 'IST',
    open: '09:15',
    close: '15:30',
    days: [1, 2, 3, 4, 5], // Mon–Fri
  },
  us: {
    key: 'us',
    label: 'NYSE/NASDAQ',
    tz: 'America/New_York',
    tzLabel: 'ET',
    open: '09:30',
    close: '16:00',
    days: [1, 2, 3, 4, 5],
  },
  uk: {
    key: 'uk',
    label: 'LSE',
    tz: 'Europe/London',
    tzLabel: 'GMT/BST',
    open: '08:00',
    close: '16:30',
    days: [1, 2, 3, 4, 5],
  },
  crypto: {
    key: 'crypto',
    label: 'Crypto',
    tz: 'UTC',
    tzLabel: 'UTC',
    open: '00:00',
    close: '24:00',
    days: [0, 1, 2, 3, 4, 5, 6],
    alwaysOpen: true,
  },
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "09:15" -> 555 minutes. */
export function parseHm(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Minutes -> "5h 48m" / "42m" / "2d 3h". */
export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

/** Wall-clock parts of `date` in `tz`: { weekday (0=Sun), minutes, hour, minute }. */
export function zonedParts(date, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  const weekday = DAY_NAMES.indexOf(get('weekday'));
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0; // some ICU builds emit 24 for midnight
  const minute = Number(get('minute'));
  return {
    weekday: weekday < 0 ? 0 : weekday,
    hour,
    minute,
    minutes: hour * 60 + minute,
  };
}

/**
 * Status of one market at `now`.
 * Returns null for unknown markets, otherwise:
 * { market, open, state, label, detail, tz, tzLabel, localTime, localDay,
 *   inMinutes, nextChange, nextDay }
 */
export function sessionStatus(marketKey, now = new Date()) {
  const def = SESSION_DEFS[marketKey];
  if (!def) return null;
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return null;

  if (def.alwaysOpen) {
    const parts = zonedParts(date, def.tz);
    return {
      market: marketKey,
      open: true,
      state: '24/7',
      label: 'Trades 24/7',
      detail: 'never closes',
      tz: def.tz,
      tzLabel: def.tzLabel,
      localTime: `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`,
      localDay: DAY_NAMES[parts.weekday],
      inMinutes: null,
      nextChange: null,
      nextDay: null,
      holiday: null,
      earlyClose: false,
      calendarCovered: true,
    };
  }

  const parts = zonedParts(date, def.tz);
  const today = localDateStr(date, def.tz);
  const holiday = today ? holidayFor(marketKey, today) : null;
  const half = today ? halfDayFor(marketKey, today) : null;
  const openMin = parseHm(def.open);
  const closeMin = half ? parseHm(half.close) : parseHm(def.close);
  const localTime = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  const localDay = DAY_NAMES[parts.weekday];
  const calendarCovered = today ? coversYear(Number(today.slice(0, 4))) : false;
  const tradingDay = def.days.includes(parts.weekday) && !holiday;

  if (tradingDay && parts.minutes >= openMin && parts.minutes < closeMin) {
    const remaining = closeMin - parts.minutes;
    const detail = half
      ? `early close ${half.close} · ${formatDuration(remaining)} left`
      : `closes in ${formatDuration(remaining)}`;
    return {
      market: marketKey,
      open: true,
      state: 'open',
      label: half ? 'Market open (early close)' : 'Market open',
      detail,
      tz: def.tz,
      tzLabel: def.tzLabel,
      localTime,
      localDay,
      inMinutes: remaining,
      nextChange: 'close',
      nextDay: null,
      holiday: null,
      earlyClose: Boolean(half),
      earlyCloseName: half?.name || null,
      calendarCovered,
    };
  }

  // Closed: when does it open again? (weekends AND holidays are skipped)
  let daysAhead = 0;
  let delta;
  if (tradingDay && parts.minutes < openMin) {
    delta = openMin - parts.minutes; // later today
  } else {
    daysAhead = 1;
    for (;;) {
      const weekday = (parts.weekday + daysAhead) % 7;
      const dateStr = today ? addDays(today, daysAhead) : null;
      const closed = !def.days.includes(weekday) || (dateStr ? Boolean(holidayFor(marketKey, dateStr)) : false);
      if (!closed || daysAhead > 21) break;
      daysAhead += 1;
    }
    delta = daysAhead * 1440 - parts.minutes + openMin;
  }

  const when = `opens in ${formatDuration(delta)}`;
  return {
    market: marketKey,
    open: false,
    state: 'closed',
    label: holiday ? 'Market closed (holiday)' : 'Market closed',
    detail: holiday ? `${holiday.name} · ${when}` : when,
    tz: def.tz,
    tzLabel: def.tzLabel,
    localTime,
    localDay,
    inMinutes: delta,
    nextChange: 'open',
    nextDay: daysAhead > 0 ? DAY_NAMES[(parts.weekday + daysAhead) % 7] : null,
    holiday: holiday?.name || null,
    earlyClose: false,
    earlyCloseName: null,
    calendarCovered,
  };
}

/** Status for every market at once. */
export function marketSessions(now = new Date()) {
  const out = {};
  for (const key of Object.keys(SESSION_DEFS)) out[key] = sessionStatus(key, now);
  return out;
}