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
  const after = sessionStatus('us', at('2026-12-31T21:30:00Z'));
  assert.equal(after.open, false);
  assert.equal(after.detail, 'opens in 17h');
  assert.equal(after.nextDay, 'Fri');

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
  const winter = sessionStatus('uk', at('2026-12-31T08:30:00Z'));
  assert.equal(winter.open, true);
  assert.equal(winter.detail, 'closes in 8h');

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
