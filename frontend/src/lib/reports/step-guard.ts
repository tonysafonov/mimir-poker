/** Structural check of a stored step (saved spots, filter files). Pure. */
import { isResultFlag } from './result-step';
import type { Step } from './types';

const POSITIONS = new Set(['EP', 'MP', 'CO', 'BTN', 'SB', 'BB', 'SBHU', 'BBHU']);
const STREETS = new Set(['preflop', 'flop', 'turn', 'river']);
const POT_TYPES = new Set(['no_flop', 'limped', 'single_raised', 'three_bet', 'four_bet_plus']);

const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isPosList = (v: unknown): v is string[] => isStrArr(v) && v.every((p) => POSITIONS.has(p));
const isNumArr = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const isStr = (v: unknown): v is string => typeof v === 'string';
/** An `sline` value's shape (backend chain.py StreetLineStep): a display key, a `prefix*`, 'A' or 'none'. */
const LINE_VALUE = /^(m?[XBCRFxbcrf]{1,48}\*?|A|none)$/;
const LOWER = /^[xbcrf]$/;

/**
 * An `sline` value some line of `street` can show, as the backend reads it (app/h2n/lines.py
 * `display_regex`, which refuses the rest with a 422): 'A' postflop only, 'none' preflop only; no
 * `m` and no leading lowercase group preflop; nothing after `F`; no two lowercase groups in a row; a
 * key (not a `prefix*`) that ends on their group only after your B or R, or `x` after your X.
 */
export function isLineValue(street: string, key: string): boolean {
  if (!LINE_VALUE.test(key)) return false;
  if (key === 'A' || key === 'none') return (key === 'none') === (street === 'preflop');
  const prefix = key.endsWith('*');
  let body = prefix ? key.slice(0, -1) : key;
  const multi = body.startsWith('m');
  if (multi) body = body.slice(1);
  const toks = [...body];
  if (toks.length === 0) return false;
  for (let i = 0; i < toks.length; i++) {
    if (i > 0 && LOWER.test(toks[i]) && LOWER.test(toks[i - 1])) return false;
    if (toks[i] === 'F' && i !== toks.length - 1) return false;
  }
  if (street === 'preflop' && (multi || LOWER.test(toks[0]))) return false;
  const last = toks[toks.length - 1];
  if (!prefix && LOWER.test(last)) {
    const before = toks.length > 1 ? toks[toks.length - 2] : '';
    if (!(before === 'B' || before === 'R' || (before === 'X' && last === 'x'))) return false;
  }
  return true;
}
const optStr = (v: unknown) => v === undefined || typeof v === 'string';

/** Structural check of a stored step (unknown kinds and malformed fields are rejected). */
export function isStep(x: unknown): x is Step {
  if (!x || typeof x !== 'object') return false;
  const s = x as Record<string, unknown>;
  if (!optStr(s.label)) return false;
  switch (s.k) {
    case 'pos': return isPosList(s.v);
    case 'stakes': return isStrArr(s.v);
    case 'mode': return s.v === 'fast' || s.v === 'regular';
    case 'tsize': return isNumArr(s.v);
    case 'date': return optStr(s.from) && optStr(s.to);
    case 'hour': return isNumArr(s.v);
    case 'dow': return isNumArr(s.v) && s.v.every((d) => Number.isInteger(d) && d >= 1 && d <= 7);
    case 'month': return isNumArr(s.v) && s.v.every((m) => Number.isInteger(m) && m >= 1 && m <= 12)
      && (s.year === undefined || (typeof s.year === 'number' && Number.isInteger(s.year)));
    case 'year': return isNumArr(s.v) && s.v.every((y) => Number.isInteger(y));
    case 'room': return isNumArr(s.v) && s.v.every((id) => Number.isInteger(id));
    // a Sessions row (local naive ISO datetimes, as the Sessions list's row filter)
    case 'session': return isStr(s.start) && isStr(s.end) && !Number.isNaN(Date.parse(s.start)) && !Number.isNaN(Date.parse(s.end));
    // a Tournaments row (hands.tournament_id values)
    case 'tourn': return isNumArr(s.v) && s.v.length > 0 && s.v.every((id) => Number.isInteger(id));
    case 'known': return true;
    case 'reached': return isStr(s.street) && (s.street === 'flop' || s.street === 'turn' || s.street === 'river');
    case 'lastact': return isStr(s.street) && STREETS.has(s.street);
    case 'wonbb': return typeof s.lo === 'number' && s.lo >= 0 && (s.hi === null || (typeof s.hi === 'number' && s.hi >= s.lo));
    case 'result': return isResultFlag(s.v);
    case 'stack': return typeof s.lo === 'number' && (s.hi === null || typeof s.hi === 'number') && (s.incl === undefined || typeof s.incl === 'boolean');
    case 'game': return isStr(s.stakes) && isStr(s.mode) && (typeof s.tsize === 'number' || s.tsize === null);
    case 'cells': return isStrArr(s.v);
    case 'hv': return isStr(s.street) && STREETS.has(s.street) && isStrArr(s.cats);
    case 'allin': return isStr(s.street) && STREETS.has(s.street);
    case 'raiser': return isPosList(s.v) && s.v.length > 0;
    case 'covering': return s.v === 'covers' || s.v === 'covered';
    case 'pot': return isStrArr(s.v) && s.v.length > 0 && s.v.every((x) => POT_TYPES.has(x))
      && (s.role === undefined || s.role === 'raiser' || s.role === 'caller')
      && (s.place === undefined || s.place === 'ip' || s.place === 'oop' || s.place === 'middle')
      && (s.players === undefined || s.players === 'heads_up' || s.players === 'multiway')
      && (s.opp === undefined || (isPosList(s.opp) && s.opp.length > 0));
    case 'noallin':
    case 'nohu': return true;
    case 'bounty': return s.v === 'bounty' || s.v === 'no_bounty';
    case 'vs': return s.v === 'regs' || s.v === 'fish';
    case 'row': return isStr(s.key);
    case 'next':
    case 'faced': return isStr(s.street) && STREETS.has(s.street) && isStr(s.a);
    case 'betsize': return isStr(s.bucket);
    case 'line': return isStr(s.dsl);
    case 'sline': {
      const street = s.street;
      return isStr(street) && STREETS.has(street) && isStrArr(s.v) && s.v.length > 0 && s.v.every((x) => isLineValue(street, x));
    }
    default: return false;
  }
}
