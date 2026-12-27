/** Run: cd frontend && npx tsx --test tests/poker-sites.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clockShort, clockText, roomOrder, SHIFT_OPTIONS, shiftedRooms, shiftLabel, shiftOf, withShift,
} from '../src/lib/config/rooms.ts';

test('shift options run -23 to +23 (as in Hand2Note room settings), 0 included', () => {
  assert.equal(SHIFT_OPTIONS.length, 47);
  assert.equal(SHIFT_OPTIONS[0], -23);
  assert.equal(SHIFT_OPTIONS[SHIFT_OPTIONS.length - 1], 23);
  assert.ok(SHIFT_OPTIONS.includes(0));
});

test('labels are signed whole hours, zero unsigned', () => {
  assert.equal(shiftLabel(3), '+3');
  assert.equal(shiftLabel(-5), '-5');
  assert.equal(shiftLabel(0), '0');
});

test('room rows: the hero\'s rooms first in the given order, then every other room in list order', () => {
  const sites = [{ code: 'PS' }, { code: 'GG' }, { code: '888' }, { code: 'WMX' }];
  assert.deepEqual(roomOrder(sites, []).map((s) => s.code), ['PS', 'GG', '888', 'WMX']);
  assert.deepEqual(roomOrder(sites, ['GG']).map((s) => s.code), ['GG', 'PS', '888', 'WMX']);
  assert.deepEqual(roomOrder(sites, ['WMX', 'GG', 'WMX', 'XX']).map((s) => s.code), ['WMX', 'GG', 'PS', '888']);
});

test('short clock words per reading rule', () => {
  assert.equal(clockShort('utc'), 'Read as UTC');
  assert.equal(clockShort('stated'), 'Time zone named in the history');
  assert.equal(clockShort('local'), "No time zone: this computer's clock");
  assert.equal(clockShort(undefined), "No time zone: this computer's clock");
});

test('withShift sets a room and drops it again at 0 (canonical: shifted rooms only)', () => {
  const a = withShift({ time_zone_shift: {} }, 'PS', 2);
  assert.deepEqual(a, { time_zone_shift: { PS: 2 } });
  const b = withShift(a, 'GG', -3);
  assert.equal(shiftOf(b, 'GG'), -3);
  assert.equal(shiftOf(b, 'WMX'), 0);
  assert.deepEqual(shiftedRooms(b).sort(), ['GG', 'PS']);
  assert.deepEqual(withShift(b, 'PS', 0), { time_zone_shift: { GG: -3 } });
});

test('clock text per rule', () => {
  assert.match(clockText('Winamax', 'utc'), /UTC/);
  assert.match(clockText('PokerStars', 'stated'), /name their time zone/);
  assert.match(clockText('888poker', 'local'), /no time zone/);
  assert.match(clockText('Room', undefined), /no time zone/);
});
