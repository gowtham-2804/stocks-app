import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SESSION_DEFS, parseHm, formatDuration, zonedParts, sessionStatus, marketSessions,
} from '../shared/session.js';

const at = (iso) => new Date(iso);

test('parseHm converts "HH:MM" to minutes', () => {
  assert.equal(parseHm('09:15'), 555);
  assert.equal(parseHm('16:00'), 960);
  assert.equal(parseHm('00:00'), 0);
});

test('formatDuration renders compact durations', () => {
  assert.equal(formatDuration(0), '0m');
  assert.equal(formatDuration(42), '42m');
  assert.equal(formatDuration(60), '1h');
  assert.equal(formatDuration(90), '1h 30m');
  assert.equal(formatDuration(360), '6h');
  assert.equal(formatDuration(1440), '1d');
  assert.equal(formatDuration(1500), '1d 1h');
  assert.equal(formatDuration(-5), '0m');
});

test('zonedParts reads wall-clock time in the right timezone', () => {
  // 2026-12-31T04:00:00Z is 09:30 IST on a Thursday
  const india = zonedParts(at('2026-12-31T04:00:00Z'), 'Asia/Kolkata');
  assert.equal(india.weekday, 4); // Thu
  assert.equal(india.hour, 9);
  assert.equal(india.minute, 30);
  assert.equal(india.minutes, 570);
  // ... and 23:00 EST the previous day in New York
  const us = zonedParts(at('2026-12-31T04:00:00Z'), 'America/New_York');
  assert.equal(us.weekday, 3); // Wed
  assert.equal(us.hour, 23);
});

test('india: open during NSE hours, closed before/after with countdown', () => {
  // 09:30 IST Thursday -> open, closes 15:30 IST => 6h left
  const open = sessionStatus('india', at('2026-12-31T04:00:00Z'));
  assert.equal(open.open, true);
  assert.equal(open.state, 'open');
  assert.equal(open.localTime, '09:30');
  assert.equal(open.localDay, 'Thu');
  assert.equal(open.detail, 'closes in 6h');
  assert.equal(open.inMinutes, 360);
  assert.equal(open.nextChange, 'close');

  // 07:30 IST Thursday -> opens in 1h 45m
  const before = sessionStatus('india', at('2026-12-31T02:00:00Z'));
  assert.equal(before.open, false);
  assert.equal(before.detail, 'opens in 1h 45m');
  assert.equal(before.nextChange, 'open');
  assert.equal(before.nextDay, null);

  // 16:00 IST Thursday -> closed, next open Friday 09:15 => 17h 15m
  const after = sessionStatus('india', at('2026-12-31T10:30:00Z'));
  assert.equal(after.open, false);
  assert.equal(after.detail, 'opens in 17h 15m');
  assert.equal(after.nextDay, 'Fri');
});

test('india: weekends roll to Monday', () => {
  // Saturday 2027-01-02 09:30 IST
  const sat = sessionStatus('india', at('2027-01-02T04:00:00Z'));
  assert.equal(sat.open, false);
  assert.equal(sat.localDay, 'Sat');
  assert.equal(sat.nextDay, 'Mon');
  // Saturday 09:30 IST -> Monday 09:15 IST = 2*1440 - 570 + 555 = 2865 min = 1d 23h 45m
  assert.equal(sat.inMinutes, 2865);
  assert.equal(sat.detail, 'opens in 1d 23h');
  // Sunday
  const sun = sessionStatus('india', at('2027-01-03T04:00:00Z'));
  assert.equal(sun.open, false);
  assert.equal(sun.nextDay, 'Mon');
});

test('us: open 09:30-16:00 ET (EST in winter, EDT in summer)', () => {
  // Winter: 15:00Z = 10:00 EST -> open, closes 16:00 => 6h
  const winter = sessionStatus('us', at('2026-12-31T15:00:00Z'));
  assert.equal(winter.open, true);
  assert.equal(winter.localTime, '10:00');
  assert.equal(winter.detail, 'closes in 6h');

  // Winter: 21:30Z = 16:30 EST -> closed, next open 09:30 next day => 17h
  const after = sessionStatus('us', at('2026-12-30T21:30:00Z')); // Wednesday
  assert.equal(after.open, false);
  assert.equal(after.detail, 'opens in 17h');
  assert.equal(after.nextDay, 'Thu');
  // Thursday 31 Dec 2026 after the close: New Year's Day (Fri 1 Jan 2027) is a
  // holiday, so the next open is Monday 4 January — 3d 17h away.
  const nye = sessionStatus('us', at('2026-12-31T21:30:00Z'));
  assert.equal(nye.open, false);
  assert.equal(nye.detail, 'opens in 3d 17h');
  assert.equal(nye.nextDay, 'Mon');

  // Summer DST: 13:00Z = 09:00 EDT -> opens in 30m
  const summer = sessionStatus('us', at('2026-07-01T13:00:00Z'));
  assert.equal(summer.open, false);
  assert.equal(summer.localTime, '09:00');
  assert.equal(summer.detail, 'opens in 30m');

  // Summer: 15:00Z = 11:00 EDT -> open
  const summerOpen = sessionStatus('us', at('2026-07-01T15:00:00Z'));
  assert.equal(summerOpen.open, true);
});

test('uk: LSE 08:00-16:30 local time, GMT in winter and BST in summer', () => {
  // Winter 08:30 GMT -> open, closes 16:30 => 8h
  const winter = sessionStatus('uk', at('2026-12-30T08:30:00Z'));
  assert.equal(winter.open, true);
  assert.equal(winter.detail, 'closes in 8h');
  assert.equal(winter.earlyClose, false);

  // Summer 06:30Z = 07:30 BST -> opens in 30m
  const summerBefore = sessionStatus('uk', at('2026-07-01T06:30:00Z'));
  assert.equal(summerBefore.open, false);
  assert.equal(summerBefore.localTime, '07:30');
  assert.equal(summerBefore.detail, 'opens in 30m');

  // Summer 07:30Z = 08:30 BST -> open
  const summerOpen = sessionStatus('uk', at('2026-07-01T07:30:00Z'));
  assert.equal(summerOpen.open, true);
});

test('crypto always trades', () => {
  const s = sessionStatus('crypto', at('2027-01-02T04:00:00Z')); // a Saturday
  assert.equal(s.open, true);
  assert.equal(s.state, '24/7');
  assert.equal(s.label, 'Trades 24/7');
  assert.equal(s.detail, 'never closes');
  assert.equal(s.inMinutes, null);
  assert.equal(s.nextChange, null);
});

test('unknown markets and invalid dates return null', () => {
  assert.equal(sessionStatus('nope'), null);
  assert.equal(sessionStatus('india', new Date('not a date')), null);
  assert.deepEqual(Object.keys(SESSION_DEFS).sort(), ['crypto', 'india', 'uk', 'us']);
});

test('marketSessions returns every market at once', () => {
  const all = marketSessions(at('2026-12-31T04:00:00Z'));
  assert.deepEqual(Object.keys(all).sort(), ['crypto', 'india', 'uk', 'us']);
  assert.equal(all.india.open, true);
  assert.equal(all.crypto.open, true);
  assert.equal(all.us.open, false); // 23:00 ET Wednesday
  assert.equal(all.uk.open, false); // 04:00 GMT Thursday
});

/* ------------------------------------------------------------------ */
/* Exchange holiday calendar (2026–2027, keyless)                      */
/* ------------------------------------------------------------------ */

import { HOLIDAYS, HALF_DAYS, COVERED_YEARS, holidayFor, halfDayFor, nextHoliday, addDays, localDateStr } from '../shared/holidays.js';

test('holidays: the published 2026/2027 lists are complete', () => {
  // NSE/BSE circulars: 16 weekday closures in 2026, 10 in 2027.
  assert.equal(HOLIDAYS.india[2026].length, 16);
  assert.equal(HOLIDAYS.india[2027].length, 10);
  assert.equal(HOLIDAYS.us[2026].length, 10);
  assert.equal(HOLIDAYS.us[2027].length, 10);
  assert.equal(HOLIDAYS.uk[2026].length, 8);
  assert.equal(HOLIDAYS.uk[2027].length, 8);
  assert.deepEqual(COVERED_YEARS, [2026, 2027]);
  // every listed date is a real calendar date and unique within its year
  for (const [market, years] of Object.entries(HOLIDAYS)) {
    for (const [year, list] of Object.entries(years)) {
      const dates = list.map((h) => h.date);
      assert.equal(new Set(dates).size, dates.length, `${market} ${year} has duplicate dates`);
      for (const d of dates) {
        assert.match(d, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(d.startsWith(year), `${d} is in the ${year} list`);
        assert.ok(addDays(d, 0) === d, `${d} round-trips`);
      }
    }
  }
  // India 2027: Diwali Laxmi Pujan (Muhurat trading) and the Holi/Good Friday cluster
  assert.deepEqual(HOLIDAYS.india[2027].map((h) => h.date), [
    '2027-01-26', '2027-03-10', '2027-03-22', '2027-03-26', '2027-04-14',
    '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16', '2027-10-29',
  ]);
  // US 2027: Juneteenth and Christmas are observed on the Friday before
  assert.ok(HOLIDAYS.us[2027].some((h) => h.date === '2027-06-18'));
  assert.ok(HOLIDAYS.us[2027].some((h) => h.date === '2027-12-24'));
  assert.ok(!HOLIDAYS.us[2027].some((h) => h.date === '2027-12-25'));
  // UK 2027: Christmas/Boxing Day substitute days are Mon 27 + Tue 28 December
  assert.deepEqual(HOLIDAYS.uk[2027].slice(-2).map((h) => h.date), ['2027-12-27', '2027-12-28']);
  // Half days exist where the exchanges publish them
  assert.equal(HALF_DAYS.uk['2026-12-31'].close, '12:30');
  assert.equal(HALF_DAYS.us['2027-11-26'].close, '13:00');
  assert.deepEqual(HALF_DAYS.india, {});
});

test('holidays: holidayFor / halfDayFor / nextHoliday behave', () => {
  assert.equal(holidayFor('india', '2027-01-26').name, 'Republic Day');
  assert.equal(holidayFor('india', '2027-01-01'), null, 'NSE trades on 1 January');
  assert.equal(holidayFor('us', '2027-01-01').name, "New Year's Day");
  assert.equal(holidayFor('uk', '2027-03-29').name, 'Easter Monday');
  assert.equal(holidayFor('india', '2030-01-01'), null, 'uncovered year');
  assert.equal(holidayFor('nope', '2027-01-01'), null);
  assert.equal(holidayFor('india', null), null);
  assert.equal(halfDayFor('uk', '2027-12-24').close, '12:30');
  assert.equal(halfDayFor('uk', '2027-12-25'), null);
  assert.equal(halfDayFor('india', '2027-10-29'), null, 'Muhurat session is a full holiday, not a half day');
  assert.equal(nextHoliday('india', '2027-01-01').date, '2027-01-26');
  assert.equal(nextHoliday('india', '2027-01-26').date, '2027-01-26', 'a holiday today is still "next"');
  assert.equal(nextHoliday('india', '2028-06-01'), null, 'beyond the covered years');
  assert.equal(localDateStr(new Date('2027-01-01T00:30:00Z'), 'Asia/Kolkata'), '2027-01-01');
  assert.equal(localDateStr(new Date('2026-12-31T20:00:00Z'), 'Asia/Kolkata'), '2027-01-01', 'IST is UTC+5:30');
  assert.equal(localDateStr(new Date('not a date'), 'UTC'), null);
});

test('india: exchange holidays close the market and the next open skips them', () => {
  // Republic Day, Tuesday 26 Jan 2027, 09:30 IST -> closed all day
  const rd = sessionStatus('india', at('2027-01-26T04:00:00Z'));
  assert.equal(rd.open, false);
  assert.equal(rd.state, 'closed');
  assert.equal(rd.holiday, 'Republic Day');
  assert.equal(rd.label, 'Market closed (holiday)');
  assert.ok(rd.detail.startsWith('Republic Day · opens in '), rd.detail);
  assert.equal(rd.nextDay, 'Wed');
  // 25 Jan 2027 23:00 IST -> the next open skips the holiday: Wed 27 Jan 09:15 = 34h15m
  const eve = sessionStatus('india', at('2027-01-25T17:30:00Z'));
  assert.equal(eve.open, false);
  assert.equal(eve.holiday, null);
  assert.equal(eve.detail, 'opens in 1d 10h');
  assert.equal(eve.nextDay, 'Wed');
  // Wed 14 Apr 2027 is a holiday and so are Thu 15 + Mon 19 Apr -> next trading day is Fri 16 Apr
  const cluster = sessionStatus('india', at('2027-04-14T04:30:00Z'));
  assert.equal(cluster.holiday, 'Dr. Baba Saheb Ambedkar Jayanti');
  assert.equal(cluster.nextDay, 'Fri');
  assert.equal(cluster.detail, 'Dr. Baba Saheb Ambedkar Jayanti · opens in 1d 23h');
  // Diwali Laxmi Pujan (Muhurat trading) is still a full holiday for the regular session
  assert.equal(sessionStatus('india', at('2027-10-29T04:00:00Z')).holiday, 'Diwali Laxmi Pujan');
  // a normal day is untouched by the calendar
  const normal = sessionStatus('india', at('2026-12-31T04:00:00Z'));
  assert.equal(normal.open, true);
  assert.equal(normal.holiday, null);
  assert.equal(normal.calendarCovered, true);
});

test('us: holidays and the 1pm early close are modelled', () => {
  const nyd = sessionStatus('us', at('2027-01-01T15:00:00Z')); // 10:00 ET
  assert.equal(nyd.open, false);
  assert.equal(nyd.holiday, "New Year's Day");
  assert.equal(nyd.nextDay, 'Mon', 'weekend follows the holiday');
  // MLK Day 2027 (Mon 18 Jan): Friday 15 Jan after the close skips the weekend + Monday
  const mlk = sessionStatus('us', at('2027-01-15T21:30:00Z')); // Fri 16:30 ET
  assert.equal(mlk.detail, 'opens in 3d 17h', 'next open is Tuesday 19 Jan');
  assert.equal(mlk.nextDay, 'Tue');
  // Day after Thanksgiving 2027: early close at 13:00 ET
  const half = sessionStatus('us', at('2027-11-26T15:00:00Z')); // 10:00 ET
  assert.equal(half.open, true);
  assert.equal(half.earlyClose, true);
  assert.equal(half.label, 'Market open (early close)');
  assert.equal(half.detail, 'early close 13:00 · 3h left');
  assert.equal(half.inMinutes, 180);
  // after the early close the market is closed
  const afterHalf = sessionStatus('us', at('2027-11-26T18:30:00Z')); // 13:30 ET
  assert.equal(afterHalf.open, false);
  assert.equal(afterHalf.nextDay, 'Mon');
  // Christmas Day observed on Friday 24 Dec 2027 -> next open Mon 27 Dec
  const xmas = sessionStatus('us', at('2027-12-24T15:00:00Z'));
  assert.equal(xmas.holiday, 'Christmas Day (observed)');
  assert.equal(xmas.nextDay, 'Mon');
});

test('uk: bank holidays and the 12:30 half days are modelled', () => {
  // Easter Monday 2027
  const em = sessionStatus('uk', at('2027-03-29T09:00:00Z'));
  assert.equal(em.open, false);
  assert.equal(em.holiday, 'Easter Monday');
  assert.equal(em.nextDay, 'Tue');
  // Christmas Day substitute Mon 27 Dec 2027 -> next open Wed 29 Dec (Tue 28 is Boxing Day)
  const xmas = sessionStatus('uk', at('2027-12-27T09:00:00Z'));
  assert.equal(xmas.holiday, 'Christmas Day (substitute)');
  assert.equal(xmas.nextDay, 'Wed');
  assert.ok(xmas.detail.startsWith('Christmas Day (substitute) · opens in '), xmas.detail);
  // New Year's Eve half day: 08:30 GMT -> early close 12:30, 4h left
  const nye = sessionStatus('uk', at('2026-12-31T08:30:00Z'));
  assert.equal(nye.open, true);
  assert.equal(nye.earlyClose, true);
  assert.equal(nye.detail, 'early close 12:30 · 4h left');
  // after the half day it is closed until Monday
  const after = sessionStatus('uk', at('2026-12-31T13:00:00Z'));
  assert.equal(after.open, false);
  assert.equal(after.nextDay, 'Mon');
});

test('calendar coverage: outside 2026–2027 the clock falls back to weekends only', () => {
  const future = sessionStatus('india', at('2030-01-01T04:00:00Z')); // Tuesday, 09:30 IST
  assert.equal(future.open, true, 'no holiday list for 2030 -> treated as a normal weekday');
  assert.equal(future.holiday, null);
  assert.equal(future.calendarCovered, false);
  const covered = sessionStatus('india', at('2027-06-01T04:00:00Z'));
  assert.equal(covered.calendarCovered, true);
  // crypto never consults the calendar
  assert.equal(sessionStatus('crypto', at('2027-01-01T00:00:00Z')).calendarCovered, true);
});
