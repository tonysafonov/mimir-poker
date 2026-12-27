/** Run: cd frontend && npx tsx --test tests/lines-dsl.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionChipLabel, actionToDsl, cleanRows, describeLine, describeRows, fromDsl, normalisePositions, rowAllowed, rowsIssues, rowsToDsl, streetHasRows, streetRowsDsl, toDsl, validateLine, ROW_ORDER } from '../src/lib/lines/dsl.ts';
import { actionsLineStep, customLineStep, isActionRows, isActionsLineStep, isLine, lineOfStep, lineStepDescription, sanitizeLineStep } from '../src/lib/lines/step.ts';
import type { ActionRows, Line, LineAction, StreetRow } from '../src/lib/lines/types.ts';
import { normaliseOwnSteps, splitOwnSteps, stripUiFields } from '../src/lib/reports/steps.ts';
import type { Step } from '../src/lib/reports/types.ts';
import { isStep } from '../src/lib/reports/step-guard.ts';

let n = 0;
const act = (p: Omit<LineAction, 'id'>): LineAction => ({ id: `t${++n}`, ...p });
const H = (street: LineAction['street'], a: LineAction['a'], extra: Partial<LineAction> = {}) => act({ street, who: 'hero', a, ...extra });
const V = (street: LineAction['street'], a: LineAction['a'], extra: Partial<LineAction> = {}) => act({ street, who: 'villain', a, ...extra });

/** The M8 gate line: hero 3-bets from BTN, villain calls, hero bets flop, villain raises. */
const GATE: Line = {
  actions: [
    H('preflop', 'raise', { raise: '3bet', pos: ['BTN'] }),
    V('preflop', 'call'),
    H('flop', 'bet'),
    V('flop', 'raise'),
  ],
};

// ── toDsl ───────────────────────────────────────────────────────────────────────────────────

test('gate line', () => {
  assert.equal(toDsl(GATE), 'pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R');
  assert.equal(describeLine(GATE), '3-Bet BTN → Villain calls → Flop: Bet → Villain raises');
  const check = validateLine(GATE);
  assert.deepEqual(check.errors, []);
  assert.equal(toDsl(check.line), 'pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R');
});

test('sides: hero H, villain V1 by default, V when not the same villain', () => {
  assert.equal(actionToDsl(H('flop', 'check')), 'H:X');
  assert.equal(actionToDsl(V('flop', 'bet')), 'V1:B');
  assert.equal(actionToDsl(V('flop', 'bet', { same: true })), 'V1:B');
  assert.equal(actionToDsl(V('flop', 'bet', { same: false })), 'V:B');
});

test('types F X C B R', () => {
  const types: [LineAction['a'], string][] = [['fold', 'F'], ['check', 'X'], ['call', 'C'], ['bet', 'B'], ['raise', 'R']];
  for (const [a, l] of types) assert.equal(actionToDsl(H('turn', a)), `H:${l}`);
});

test('raise kinds: open -> fr, 3bet -> 3b (preflop only), any -> none; kinds only on raises', () => {
  assert.equal(actionToDsl(H('preflop', 'raise', { raise: 'open' })), 'H:R[fr]');
  assert.equal(actionToDsl(H('preflop', 'raise', { raise: '3bet' })), 'H:R[3b]');
  assert.equal(actionToDsl(H('preflop', 'raise', { raise: 'any' })), 'H:R');
  assert.equal(actionToDsl(H('flop', 'raise', { raise: 'open' })), 'H:R[fr]');
  assert.equal(actionToDsl(H('flop', 'raise', { raise: '3bet' })), 'H:R');
  assert.equal(actionToDsl(H('preflop', 'call', { raise: 'open' })), 'H:C');
  assert.equal(actionToDsl(V('preflop', 'raise', { raise: 'open', pos: ['CO', 'BTN'] })), 'V1:R[fr,pos=CO+BTN]');
});

test('last and positions: table order, deduplicated, all six = any', () => {
  assert.equal(actionToDsl(H('flop', 'bet', { last: true })), 'H:B[last]');
  assert.equal(actionToDsl(H('preflop', 'raise', { raise: 'open', last: true, pos: ['BB', 'SB'] })), 'H:R[fr,last,pos=SB+BB]');
  assert.equal(actionToDsl(H('flop', 'bet', { pos: ['BTN', 'BTN'] })), 'H:B[pos=BTN]');
  assert.equal(actionToDsl(H('flop', 'bet', { pos: ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'] })), 'H:B');
  assert.equal(actionToDsl(H('flop', 'bet', { pos: [] })), 'H:B');
  assert.deepEqual(normalisePositions(['BB', 'EP', 'CO']), ['EP', 'CO', 'BB']);
  assert.deepEqual(normalisePositions(undefined), []);
});

test('streets in order whatever the action order; empty streets dropped; empty line is ""', () => {
  const line: Line = { actions: [H('river', 'bet'), H('preflop', 'call'), V('turn', 'check'), H('preflop', 'fold')] };
  assert.equal(toDsl(line), 'pre: H:C > H:F; turn: V1:X; river: H:B');
  assert.equal(toDsl({ actions: [] }), '');
  assert.equal(toDsl({ actions: [H('turn', 'bet')] }), 'turn: H:B');
});

test('three-street line with mixed villains', () => {
  const line: Line = {
    actions: [
      V('preflop', 'raise', { raise: 'open', pos: ['CO'] }),
      H('preflop', 'call', { last: true, pos: ['BB'] }),
      H('flop', 'check'),
      V('flop', 'bet'),
      H('flop', 'call'),
      H('turn', 'check'),
      V('turn', 'check', { same: false }),
      H('river', 'bet', { last: true }),
    ],
  };
  assert.equal(
    toDsl(line),
    'pre: V1:R[fr,pos=CO] > H:C[last,pos=BB]; flop: H:X > V1:B > H:C; turn: H:X > V:X; river: H:B[last]',
  );
  assert.equal(
    describeLine(line),
    'Villain CO raises first → Call BB (last) → Flop: Check → Villain bets → Call → Turn: Check → Any villain checks → River: Bet (last)',
  );
  assert.deepEqual(validateLine(line).errors, []);
});

// ── describeLine ────────────────────────────────────────────────────────────────────────────

test('describeLine: raise kinds, hero bets are always "Bet", empty line', () => {
  assert.equal(describeLine({ actions: [] }), '');
  assert.equal(describeLine({ actions: [H('preflop', 'raise', { raise: 'open' })] }), 'First Raise');
  assert.equal(describeLine({ actions: [H('preflop', 'raise')] }), 'Raise');
  assert.equal(describeLine({ actions: [H('flop', 'raise', { raise: 'open' })] }), 'Flop: First Raise');
  assert.equal(describeLine({ actions: [V('preflop', 'raise', { raise: '3bet' })] }), 'Villain 3-bets');
  assert.equal(describeLine({ actions: [V('flop', 'raise', { raise: 'open' })] }), 'Flop: Villain raises first');
  // villain raised last preflop: hero's flop bet is a donk / plain bet
  assert.equal(
    describeLine({ actions: [H('preflop', 'raise'), V('preflop', 'raise'), H('preflop', 'call'), H('flop', 'bet')] }),
    'Raise → Villain raises → Call → Flop: Bet',
  );
  // villain bet first on the flop
  assert.equal(
    describeLine({ actions: [H('preflop', 'raise'), V('preflop', 'call'), V('flop', 'bet'), H('flop', 'raise'), V('flop', 'call'), H('turn', 'bet')] }),
    'Raise → Villain calls → Flop: Villain bets → Raise → Villain calls → Turn: Bet',
  );
  assert.equal(describeLine({ actions: [H('flop', 'bet', { pos: ['SB', 'BB'] })] }), 'Flop: Bet SB/BB');
});

// ── validateLine ────────────────────────────────────────────────────────────────────────────

test('validateLine normalises: street order, raise kind only on raises, 3-bet only preflop, hero has no `same`', () => {
  const line: Line = {
    actions: [
      H('flop', 'raise', { raise: '3bet' }),
      H('preflop', 'call', { raise: 'open', same: false, last: false }),
      V('preflop', 'raise', { pos: ['BB', 'BTN'] }),
    ],
  };
  const { line: norm } = validateLine(line);
  assert.deepEqual(norm.actions.map((a) => [a.street, a.who, a.a]), [['preflop', 'hero', 'call'], ['preflop', 'villain', 'raise'], ['flop', 'hero', 'raise']]);
  assert.equal(norm.actions[0].raise, undefined);
  assert.equal(norm.actions[0].same, undefined);
  assert.equal(norm.actions[0].last, undefined);
  assert.deepEqual(norm.actions[1].pos, ['BTN', 'BB']);
  assert.equal(norm.actions[1].same, true);
  assert.equal(norm.actions[2].raise, undefined);
  // ids are kept (the builder keeps its selection)
  assert.deepEqual(norm.actions.map((a) => a.id), [line.actions[1].id, line.actions[2].id, line.actions[0].id]);
});

test('validateLine: preflop check is the big blind', () => {
  const { line, errors } = validateLine({ actions: [V('preflop', 'call'), H('preflop', 'check', { pos: ['SB', 'BB'] })] });
  assert.deepEqual(errors, []);
  assert.deepEqual(line.actions[1].pos, ['BB']);
  assert.equal(toDsl(line), 'pre: V1:C > H:X[pos=BB]');
  assert.deepEqual(validateLine({ actions: [H('preflop', 'check')] }).line.actions[0].pos, ['BB']);
});

test('validateLine errors', () => {
  const errs = (actions: LineAction[]) => validateLine({ actions }).errors;
  assert.deepEqual(errs([]), ['Add at least one action.']);
  assert.deepEqual(errs([H('preflop', 'bet')]), ['Preflop has no bets: use a raise.']);
  assert.deepEqual(errs([V('preflop', 'raise'), H('preflop', 'check')]), ['Preflop: nobody can check after a raise.']);
  assert.deepEqual(errs([H('flop', 'bet'), V('flop', 'check')]), ['Flop: nobody can check after a bet.']);
  assert.deepEqual(errs([V('turn', 'bet'), H('turn', 'bet')]), ['Turn: a bet after a bet is a raise.']);
  assert.deepEqual(errs([V('preflop', 'raise'), H('preflop', 'raise', { raise: 'open' })]), ['Preflop: First Raise has to be the first raise.']);
  assert.deepEqual(errs([V('flop', 'bet'), V('flop', 'raise', { same: false }), H('flop', 'raise', { raise: 'open' })]), ['Flop: First Raise has to be the first raise.']);
  assert.deepEqual(
    errs([V('preflop', 'raise'), H('preflop', 'raise'), V('preflop', 'raise', { same: false }), H('preflop', 'raise', { raise: '3bet' })]),
    ['Preflop: a 3-bet comes right after the first raise.'],
  );
  assert.deepEqual(errs([H('flop', 'check'), H('flop', 'bet')]), ["Flop: Hero acts twice in a row; add the other player's action between."]);
  assert.deepEqual(errs([V('flop', 'bet'), V('flop', 'raise')]), ["Flop: The villain acts twice in a row; add the other player's action between."]);
  // two different villains in a row are fine
  assert.deepEqual(errs([V('preflop', 'raise'), V('preflop', 'call', { same: false }), H('preflop', 'raise')]), []);
  assert.deepEqual(
    errs([H('river', 'bet', { last: true }), V('river', 'raise'), H('river', 'call')]),
    ['River: Hero acts again after an action marked last.'],
  );
  // last on another street does not matter
  assert.deepEqual(errs([H('preflop', 'call', { last: true }), H('flop', 'bet')]), []);
});

test("bubble option: first player's action on street (as Hand2Note, matcher `first`)", () => {
  assert.equal(actionToDsl(H('flop', 'check', { first: true })), 'H:X[first]');
  assert.equal(actionToDsl(V('turn', 'bet', { first: true, last: true })), 'V1:B[first,last]');
  assert.equal(actionChipLabel(H('flop', 'check', { first: true })), 'Hero checks (first)');
  assert.equal(actionChipLabel(V('turn', 'bet', { first: true, last: true })), 'Villain bets (first, last)');
  const line: Line = { actions: [H('flop', 'check', { first: true }), V('flop', 'bet'), H('flop', 'raise')] };
  const dsl = toDsl(line);
  assert.equal(dsl, 'flop: H:X[first] > V1:B > H:R');
  const back = fromDsl(dsl);
  assert.equal(back?.actions[0].first, true);
  assert.equal(back && toDsl(back), dsl);
  assert.equal(validateLine(line).errors.length, 0);
  // a later action of the same player on the street can't be his first
  assert.deepEqual(validateLine({ actions: [H('flop', 'check'), V('flop', 'bet'), H('flop', 'raise', { first: true })] }).errors,
    ['Flop: Hero acted earlier on this street, so this cannot be the first action.']);
  // another street or another actor is fine
  assert.deepEqual(validateLine({ actions: [H('preflop', 'call'), H('flop', 'bet', { first: true }), V('flop', 'raise', { first: true })] }).errors, []);
  assert.equal(isLine({ actions: [{ id: 'x', street: 'flop', who: 'hero', a: 'bet', first: 'yes' }] }), false);
});

test('bubble options: relative position (ipv / oopv, ipl / oopl) and size in bb (amt=)', () => {
  assert.equal(actionToDsl(H('flop', 'bet', { vsVpip: 'ip', size: { lo: 2, hi: 5 } })), 'H:B[ipv,amt=2-5]');
  assert.equal(actionToDsl(V('turn', 'raise', { vsActive: 'oop', size: { lo: 10, hi: null } })), 'V1:R[oopl,amt=10-]');
  assert.equal(actionToDsl(H('flop', 'call', { last: true, vsActive: 'ip', vsVpip: 'oop', size: { lo: 0, hi: 3.5 } })), 'H:C[last,ipl,oopv,amt=0-3.5]');
  // no size on a fold / check
  assert.equal(actionToDsl(H('flop', 'check', { size: { lo: 1, hi: 2 } })), 'H:X');
  assert.equal(actionChipLabel(H('flop', 'bet', { vsVpip: 'ip', size: { lo: 2, hi: 5 } })), 'Hero bets 2-5 bb, IP to VPIPed');
  assert.equal(actionChipLabel(V('river', 'raise', { size: { lo: 0, hi: 4 }, vsActive: 'oop', last: true })), 'Villain raises up to 4 bb, OOP to active (last)');
  const line: Line = { actions: [H('flop', 'bet', { vsVpip: 'oop', size: { lo: 1.5, hi: null } }), V('flop', 'raise', { vsActive: 'ip' })] };
  const dsl = toDsl(line);
  assert.equal(dsl, 'flop: H:B[oopv,amt=1.5-] > V1:R[ipl]');
  const back = fromDsl(dsl);
  assert.equal(back && toDsl(back), dsl);
  assert.equal(fromDsl('flop: H:B[amt=5-2]'), null);
  // normalise drops an empty size and the size of a check
  const norm = validateLine({ actions: [H('flop', 'check', { size: { lo: 1, hi: null } }), V('flop', 'bet', { size: { lo: 0, hi: null } })] }).line;
  assert.equal(norm.actions[0].size, undefined);
  assert.equal(norm.actions[1].size, undefined);
  assert.equal(isLine({ actions: [{ id: 'x', street: 'flop', who: 'hero', a: 'bet', size: { lo: 3, hi: 1 } }] }), false);
  // the matcher has no opportunity rule for a sized last bet / raise
  assert.deepEqual(validateLine({ actions: [H('flop', 'bet', { size: { lo: 2, hi: null } })] }).errors, [
    'A size on the line\'s last bet is not supported: put it on an earlier action or a call.',
  ]);
  assert.deepEqual(validateLine({ actions: [H('flop', 'bet', { size: { lo: 2, hi: null } }), V('flop', 'call')] }).errors, []);
  assert.equal(isLine({ actions: [{ id: 'x', street: 'flop', who: 'hero', a: 'bet', vsVpip: 'ip', size: { lo: 1, hi: null } }] }), true);
});

// ── rowsToDsl ───────────────────────────────────────────────────────────────────────────────

const rows = (streets: ActionRows['streets'], last: ActionRows['last'] = {}, faced?: ActionRows['faced']): ActionRows =>
  faced ? { streets, last, faced } : { streets, last };

test('each row is hero\'s whole action on the street', () => {
  const expect: Record<StreetRow, string> = {
    raise: 'H:R[first]', raise_fold: 'H:R[first] > V:R[skipc] > H:F[skipa,last]', raise_call: 'H:R[first] > V:R[skipc] > H:C[skipa]', raise_raise: 'H:R[first] > V:R[skipc] > H:R[skipa]',
    fold: 'H:F[first,last]',
    call: 'H:C[first]', call_fold: 'H:C[first] > V:R[skipc] > H:F[skipa,last]', call_call: 'H:C[first] > V:R[skipc] > H:C[skipa]', call_raise: 'H:C[first] > V:R[skipc] > H:R[skipa]',
    bet: 'H:B[first]', bet_fold: 'H:B[first] > V:R[skipc] > H:F[skipa,last]', bet_call: 'H:B[first] > V:R[skipc] > H:C[skipa]', bet_raise: 'H:B[first] > V:R[skipc] > H:R[skipa]',
    check: 'H:X[first]', check_fold: 'H:X[first] > V:B[skipc] > H:F[skipa,last]', check_call: 'H:X[first] > V:B[skipc] > H:C[skipa]', check_raise: 'H:X[first] > V:B[skipc] > H:R[skipa]',
  };
  for (const r of ROW_ORDER) assert.equal(rowsToDsl(rows({ flop: [r] })), `flop: ${expect[r]}`, r);
});

test('postflop pair rows are hero\'s first two actions; preflop pair rows ending in a call / raise are exact', () => {
  // Hand2Note: a postflop pair row (Check Raise, ...) matches whatever follows the hero's
  // second action; the preflop ones (Raise Call, ...) match only when it ends his preflop
  for (const street of ['flop', 'turn', 'river'] as const) {
    assert.deepEqual(streetRowsDsl(rows({ [street]: ['check_raise'] }), street), ['H:X[first] > V:B[skipc] > H:R[skipa]']);
  }
  assert.equal(rowsToDsl(rows({ preflop: ['raise_call', 'call_raise', 'raise_fold'] })),
    'pre: H:R[first] > V:R[skipc] > H:F[skipa,last] | H:R[first] > V:R[skipc] > H:C[skipa,last] | H:C[first] > V:R[skipc] > H:R[skipa,last]');
});

test('a flop / turn single row is hero\'s whole action there when a later street has rows', () => {
  // Hand2Note: with a turn / river action filter, a flop hand whose action is a row outside
  // the selection and listed after it (Bet Call after Bet) is dropped
  assert.equal(rowsToDsl(rows({ flop: ['bet'], turn: ['bet'] })), 'flop: H:B[first,last]; turn: H:B[first]');
  assert.equal(rowsToDsl(rows({ flop: ['bet'], river: ['check'] })), 'flop: H:B[first,last]; river: H:X[first]');
  assert.equal(rowsToDsl(rows({ turn: ['check'], river: ['bet'] })), 'turn: H:X[first,last]; river: H:B[first]');
  // pair rows come last in the row list: unchanged; preflop has no such rule
  assert.equal(rowsToDsl(rows({ flop: ['bet', 'bet_call'], turn: ['bet'] })), 'flop: H:B[first,last] | H:B[first] > V:R[skipc] > H:C[skipa]; turn: H:B[first]');
  assert.equal(rowsToDsl(rows({ preflop: ['raise'], flop: ['bet'] })), 'pre: H:R[first]; flop: H:B[first]');
});

test('a row is anchored: first on hero\'s first action; the last box makes it hero\'s whole action', () => {
  assert.equal(rowsToDsl(rows({ turn: ['bet_call'] }, { turn: true })), 'turn: H:B[first] > V:R[skipc] > H:C[skipa,last]');
  assert.equal(rowsToDsl(rows({ turn: ['check'] }, { turn: true })), 'turn: H:X[first,last]');
  assert.equal(rowsToDsl(rows({ preflop: ['raise'] }, { preflop: true })), 'pre: H:R[first,last]');
  // last on a street without rows does nothing
  assert.equal(rowsToDsl(rows({ flop: ['bet'] }, { turn: true })), 'flop: H:B[first]');
});

test('rows of a street OR\'d in canonical order, streets AND\'d in order', () => {
  assert.equal(
    rowsToDsl(rows({ river: ['check_fold'], flop: ['check_raise', 'bet_call'], preflop: ['call', 'raise'] })),
    'pre: H:R[first] | H:C[first]; flop: H:B[first] > V:R[skipc] > H:C[skipa] | H:X[first] > V:B[skipc] > H:R[skipa]; river: H:X[first] > V:B[skipc] > H:F[skipa,last]',
  );
  assert.equal(rowsToDsl(rows({ flop: ['bet', 'bet'] })), 'flop: H:B[first]');
  assert.equal(rowsToDsl(rows({})), '');
  assert.equal(rowsToDsl(rows({ flop: [] })), '');
});

test('preflop has no bet rows and no check_* rows; the BB check stays', () => {
  assert.equal(rowAllowed('preflop', 'bet'), false);
  assert.equal(rowAllowed('preflop', 'bet_call'), false);
  assert.equal(rowAllowed('preflop', 'check_raise'), false);
  assert.equal(rowAllowed('preflop', 'check'), true);
  assert.equal(rowAllowed('flop', 'check_raise'), true);
  assert.equal(rowsToDsl(rows({ preflop: ['bet', 'check_fold', 'check', 'fold'] })), 'pre: H:F[first,last] | H:X[first]');
});

test('the Hand2Note example: Preflop Raise + Flop Bet Call + Turn Check Fold', () => {
  const r = rows({ preflop: ['raise'], flop: ['bet_call'], turn: ['check_fold'] });
  assert.equal(rowsToDsl(r), 'pre: H:R[first]; flop: H:B[first] > V:R[skipc] > H:C[skipa]; turn: H:X[first] > V:B[skipc] > H:F[skipa,last]');
  assert.equal(describeRows(r), 'Preflop: Raise · Flop: Bet Call · Turn: Check Fold');
});

test('describeRows lists rows per street, marks last, faced first', () => {
  assert.equal(describeRows(rows({ flop: ['bet_call'], turn: ['check_fold'] })), 'Flop: Bet Call · Turn: Check Fold');
  assert.equal(describeRows(rows({ preflop: ['call_fold', 'raise'] })), 'Preflop: Raise, Call Fold');
  assert.equal(describeRows(rows({ flop: ['bet'] }, { flop: true })), 'Flop: Bet (last)');
  // Hand2Note lists rows in a fixed order: Fold, Call, Raise, Check, ...
  assert.equal(describeRows(rows({ preflop: ['raise', 'call'] })), 'Preflop: Call, Raise');
  assert.equal(describeRows(rows({ flop: ['check_raise', 'bet', 'fold'] })), 'Flop: Fold, Bet, Check Raise');
  assert.equal(describeRows(rows({ preflop: ['raise'] }, {}, ['one_limp', 'open_raise'])), 'Faced One Limp, Open Raise · Preflop: Raise');
  assert.equal(describeRows(rows({})), '');
});

// ── Faced preflop ───────────────────────────────────────────────────────────────────────────

test('faced preflop: villain actions in front of hero\'s first action', () => {
  const pre = (faced: ActionRows['faced'], streets: ActionRows['streets'] = {}, last = false) =>
    streetRowsDsl(rows(streets, { preflop: last }, faced), 'preflop');
  assert.deepEqual(pre(['open_raise'], { preflop: ['call', 'raise_fold'] }), ['V:R[open] > H:R[first] > V:R[skipc] > H:F[skipa,last]', 'V:R[open] > H:C[first]']);
  assert.deepEqual(pre(['one_limp'], { preflop: ['raise'] }), ['V:C[open] > H:R[first]']);
  assert.deepEqual(pre(['two_plus_limps'], { preflop: ['raise'] }), ['V:C[limp] > V:C > H:R[first]']);
  assert.deepEqual(pre(['limp_raise'], { preflop: ['fold'] }), ['V:C[open] > V:R > H:F[first,last]']);
  assert.deepEqual(pre(['open_3bet'], { preflop: ['call'] }), ['V:R[open] > V:R > H:C[first]']);
  assert.deepEqual(pre(['raise_call'], { preflop: ['raise'] }), ['V:R[open] > V:C > H:R[first]']);
  assert.deepEqual(
    pre(['raise_calls'], { preflop: ['raise'] }),
    ['V:R[open] > V:C > V:C > H:R[first]', 'V:R[open] > V:C > V:C > V:C > H:R[first]'],
  );
  // the last box adds nothing: the row's final hero action is already last
  assert.deepEqual(pre(['open_raise'], { preflop: ['raise_call'] }, true), ['V:R[open] > H:R[first] > V:R[skipc] > H:C[skipa,last]']);
});

test('faced Unopened: `open` on hero\'s first raise / call; folds and checks cannot be expressed', () => {
  const pre = (streets: ActionRows['streets']) => streetRowsDsl(rows(streets, {}, ['unopened']), 'preflop');
  assert.deepEqual(
    pre({ preflop: ['raise', 'raise_call', 'call', 'fold'] }),
    ['H:R[first,open]', 'H:R[first,open] > V:R[skipc] > H:C[skipa,last]', 'H:C[first,open]'],
  );
  assert.deepEqual(pre({ preflop: ['fold'] }), []);
  assert.deepEqual(pre({}), ['H:C[first,open]', 'H:R[first,open]']);
});

test('faced alone: any first action (checks only behind limps); several faced OR\'d', () => {
  assert.equal(rowsToDsl(rows({}, {}, ['open_raise'])), 'pre: V:R[open] > H:F[first] | V:R[open] > H:C[first] | V:R[open] > H:R[first]');
  assert.equal(
    rowsToDsl(rows({}, {}, ['one_limp'])),
    'pre: V:C[open] > H:F[first] | V:C[open] > H:X[first] | V:C[open] > H:C[first] | V:C[open] > H:R[first]',
  );
  assert.equal(
    rowsToDsl(rows({ preflop: ['raise'], flop: ['bet'] }, {}, ['open_raise', 'unopened'])),
    'pre: H:R[first,open] | V:R[open] > H:R[first]; flop: H:B[first]',
  );
  assert.equal(rowsToDsl(rows({ preflop: ['fold'] }, {}, ['unopened'])), '');
});

test('faced 3-Bet / 4-Bet / 5-Bet: hero\'s raise and the re-raise he faces (as Hand2Note\'s Faced 3-Bet / 4-Bet / 5-Bet items match)', () => {
  const pre = (faced: ActionRows['faced'], streets: ActionRows['streets'] = {}, last = false) =>
    streetRowsDsl(rows(streets, { preflop: last }, faced), 'preflop');
  // hero raises (opening), villain raises
  assert.deepEqual(pre(['three_bet']), ['H:R[first,open] > V:R']);
  assert.deepEqual(pre(['three_bet'], { preflop: ['raise_call', 'raise_fold'] }), [
    'H:R[first,open] > V:R > H:F[skipa,last]', 'H:R[first,open] > V:R > H:C[skipa,last]',
  ]);
  // villain raises (opening), hero raises, villain raises
  assert.deepEqual(pre(['four_bet'], { preflop: ['raise', 'raise_raise'] }), [
    'V:R[open] > H:R[first] > V:R', 'V:R[open] > H:R[first] > V:R > H:R[skipa,last]',
  ]);
  // hero raises (opening), villain raises, hero raises, villain raises: no row is hero's answer
  assert.deepEqual(pre(['five_bet'], { preflop: ['raise'] }), ['H:R[first,open] > V:R > H:R > V:R']);
  assert.deepEqual(pre(['five_bet'], { preflop: ['raise_call'] }), []);
  // hero's first action is the raise: other rows cannot combine
  assert.deepEqual(pre(['three_bet'], { preflop: ['call', 'fold'] }), []);
  assert.deepEqual(rowsIssues(rows({ preflop: ['call'] }, {}, ['four_bet'])), [
    'Faced 4-Bet cannot be combined with the selected preflop actions: nothing is left to match.',
  ]);
  // Raise with the last box: nothing after hero's raise
  assert.deepEqual(pre(['three_bet'], { preflop: ['raise'] }, true), ['H:R[first,open,last] > V:R']);
  assert.deepEqual(pre(['five_bet'], { preflop: ['raise'] }, true), []);
  assert.equal(describeRows(rows({}, {}, ['five_bet', 'three_bet'])), 'Faced 3-Bet, 5-Bet');
  // chip text in the order Hand2Note lists them: 1 Limp and Raise after 5-Bet
  assert.equal(describeRows(rows({}, {}, ['limp_raise', 'open_raise', 'three_bet'])), 'Faced Open Raise, 3-Bet, 1 Limp and Raise');
});

test('rowsIssues: a Faced Preflop pick with nothing to match is an error, not silently dropped', () => {
  assert.deepEqual(rowsIssues(rows({ preflop: ['fold'] }, {}, ['unopened'])), [
    'Faced Unopened cannot be combined with the selected preflop actions: nothing is left to match.',
  ]);
  assert.equal(rowsIssues(rows({ preflop: ['check'] }, {}, ['open_raise'])).length, 1);
  assert.equal(rowsIssues(rows({ preflop: ['check'] }, {}, ['open_raise', 'one_limp'])).length, 1);
  assert.deepEqual(rowsIssues(rows({ preflop: ['check', 'call'] }, {}, ['open_raise'])), []);
  assert.deepEqual(rowsIssues(rows({}, {}, ['unopened'])), []);
  assert.deepEqual(rowsIssues(rows({ flop: ['bet'] })), []);
  assert.equal(actionsLineStep(rows({ preflop: ['fold'] }, {}, ['unopened'])), null);
  // chip labels list only what is emitted
  assert.equal(describeRows(rows({ preflop: ['check'] }, {}, ['open_raise', 'one_limp'])), 'Faced One Limp · Preflop: Check');
});

test('validateLine: an actor that folded cannot act later', () => {
  const errs = (actions: LineAction[]) => validateLine({ actions }).errors;
  assert.deepEqual(errs([H('preflop', 'call'), H('flop', 'fold'), H('turn', 'bet')]), ['Hero folded earlier and cannot act again.']);
  assert.deepEqual(errs([V('flop', 'bet'), H('flop', 'fold'), H('turn', 'check')]), ['Hero folded earlier and cannot act again.']);
  assert.deepEqual(
    errs([V('flop', 'bet'), H('flop', 'call'), V('turn', 'fold'), H('turn', 'bet'), V('river', 'check')]),
    ['The villain folded earlier and cannot act again.'],
  );
  // another villain (not bound) may still act
  assert.deepEqual(errs([V('flop', 'fold'), H('flop', 'bet'), V('turn', 'check', { same: false })]), []);
});

test('cleanRows / streetHasRows', () => {
  const r: ActionRows = { streets: { flop: ['bet_call', 'bet'], turn: [], preflop: ['bet'] }, last: { flop: false, turn: true }, faced: ['open_raise', 'unopened'] };
  assert.deepEqual(cleanRows(r), { streets: { flop: ['bet', 'bet_call'] }, last: { turn: true }, faced: ['unopened', 'open_raise'] });
  assert.equal(streetHasRows(r, 'flop'), true);
  assert.equal(streetHasRows(r, 'turn'), false);
  assert.equal(streetHasRows(r, 'preflop'), true); // faced
  assert.equal(streetHasRows({ streets: { preflop: ['bet'] }, last: {} }, 'preflop'), false);
});

// ── fromDsl ─────────────────────────────────────────────────────────────────────────────────

const strip = (l: Line | null) => l && l.actions.map((a) => {
  const rest: Partial<LineAction> = { ...a };
  delete rest.id;
  return rest;
});

test('fromDsl inverts toDsl', () => {
  const back = fromDsl(toDsl(GATE));
  assert.ok(back);
  assert.equal(toDsl(back), toDsl(GATE));
  assert.deepEqual(strip(back), [
    { street: 'preflop', who: 'hero', a: 'raise', raise: '3bet', pos: ['BTN'] },
    { street: 'preflop', who: 'villain', a: 'call', same: true },
    { street: 'flop', who: 'hero', a: 'bet' },
    { street: 'flop', who: 'villain', a: 'raise', same: true },
  ]);
  const l2 = fromDsl('pre: V:R[fr,pos=SB+BB] > H:C[last]; river: H:X');
  assert.deepEqual(strip(l2), [
    { street: 'preflop', who: 'villain', a: 'raise', same: false, raise: 'open', pos: ['SB', 'BB'] },
    { street: 'preflop', who: 'hero', a: 'call', last: true },
    { street: 'river', who: 'hero', a: 'check' },
  ]);
});

test('fromDsl gives null for what the builder cannot show', () => {
  assert.equal(fromDsl(''), null);
  assert.equal(fromDsl('pre: H:R | H:C'), null);
  assert.equal(fromDsl('pre: H:C[limp]'), null);
  assert.equal(fromDsl('pre: H:C[amt=x-]'), null);
  assert.equal(fromDsl('flop: H:B; pre: H:R'), null);
  assert.equal(fromDsl('pre: H:Q'), null);
  assert.equal(fromDsl('pre: H:R[pos=XX]'), null);
  assert.equal(fromDsl('nope'), null);
});

// ── Line steps ──────────────────────────────────────────────────────────────────────────────

test('stripUiFields drops rows / line / name of line steps, keeps dsl and label', () => {
  const a = actionsLineStep(rows({ flop: ['bet'] }))!;
  const c = customLineStep(GATE, 'Mine')!;
  assert.deepEqual(stripUiFields([a, c]), [
    { k: 'line', dsl: 'flop: H:B[first]', label: 'Flop: Bet' },
    { k: 'line', dsl: 'pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R', label: 'Mine' },
  ]);
  assert.deepEqual(stripUiFields([c], false), [{ k: 'line', dsl: 'pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R' }]);
  // the page state is not touched
  assert.ok(a.rows && c.line && c.name);
});

test('actionChipLabel', async () => {
  const { actionChipLabel } = await import('../src/lib/lines/dsl.ts');
  assert.equal(actionChipLabel(H('preflop', 'raise', { raise: '3bet', pos: ['BTN'] })), 'Hero BTN 3-bets');
  assert.equal(actionChipLabel(V('preflop', 'call')), 'Villain calls');
  assert.equal(actionChipLabel(V('flop', 'check', { same: false, last: true })), 'Any villain checks (last)');
  assert.equal(actionChipLabel(H('preflop', 'raise', { raise: 'open' })), 'Hero raises first');
  assert.equal(actionChipLabel(H('turn', 'raise', { raise: 'open' })), 'Hero raises first');
});

test('lineStepDescription: the line, not its name', async () => {
  const { lineStepDescription } = await import('../src/lib/lines/step.ts');
  assert.equal(lineStepDescription(customLineStep(GATE, 'Gate')!), '3-Bet BTN → Villain calls → Flop: Bet → Villain raises');
  assert.equal(lineStepDescription(actionsLineStep(rows({ flop: ['bet'] }))!), 'Flop: Bet');
  assert.equal(lineStepDescription({ k: 'line', dsl: 'flop: H:B | H:X' }), 'flop: H:B | H:X');
});

test('a saved Actions-tab step gets its notation re-derived from its rows', () => {
  const rows: ActionRows = { streets: { preflop: ['raise'] }, last: {} };
  const old = { k: 'line', dsl: 'pre: H:R[first,last]', label: 'Preflop: Raise', rows } as unknown as Step;
  const fresh = actionsLineStep(rows);
  assert.ok(fresh);
  assert.notEqual(fresh.dsl, 'pre: H:R[first,last]');
  assert.deepEqual(sanitizeLineStep(old), { ...old, dsl: fresh.dsl });
  // a builder line (no rows) keeps its notation
  const custom = { k: 'line', dsl: 'flop: H:B[first,last]', label: 'Custom Filter' } as Step;
  assert.deepEqual(sanitizeLineStep(custom), custom);
});

test('customLineStep: notation, label = name or description, model kept', () => {
  const s = customLineStep(GATE);
  assert.ok(s);
  assert.equal(s.k, 'line');
  assert.equal(s.dsl, 'pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R');
  assert.equal(s.label, 'Custom Filter');
  assert.equal(lineStepDescription(s), '3-Bet BTN → Villain calls → Flop: Bet → Villain raises');
  assert.equal(s.name, undefined);
  assert.equal(s.line?.actions.length, 4);
  const named = customLineStep(GATE, '  3BP raised  ');
  assert.equal(named?.label, '3BP raised');
  assert.equal(named?.name, '3BP raised');
  assert.equal(customLineStep({ actions: [] }), null);
  assert.equal(customLineStep({ actions: [H('preflop', 'bet')] }), null);
  assert.equal(isActionsLineStep(s), false);
  assert.equal(lineOfStep(s), s.line);
  assert.equal(isStep(s), true);
  // a line step without a model (e.g. typed by hand) is parsed back when possible
  assert.equal(toDsl(lineOfStep({ k: 'line', dsl: 'flop: H:B' })!), 'flop: H:B');
  assert.equal(lineOfStep({ k: 'line', dsl: 'flop: H:B | H:X' }), null);
});

test('actionsLineStep: one step from the rows, null when empty', () => {
  const s = actionsLineStep(rows({ flop: ['bet_call'], turn: ['check_fold'] }));
  assert.ok(s);
  assert.equal(s.dsl, 'flop: H:B[first] > V:R[skipc] > H:C[skipa]; turn: H:X[first] > V:B[skipc] > H:F[skipa,last]');
  assert.equal(s.label, 'Flop: Bet Call · Turn: Check Fold');
  assert.deepEqual(s.rows, { streets: { flop: ['bet_call'], turn: ['check_fold'] }, last: {} });
  assert.equal(isActionsLineStep(s), true);
  assert.equal(isStep(s), true);
  assert.equal(actionsLineStep(rows({})), null);
  assert.equal(actionsLineStep(rows({ preflop: ['fold'] }, {}, ['unopened'])), null);
});

test('own steps: Actions-tab and Custom Filter line steps, spot steps first', () => {
  const a = actionsLineStep(rows({ flop: ['bet'] }))!;
  const c = customLineStep(GATE)!;
  const pos: Step = { k: 'pos', v: ['BTN'] };
  const row: Step = { k: 'row', key: 'P01', label: 'Raise 1st In' };
  const parts = splitOwnSteps([pos, c, a, row]);
  assert.equal(parts.actions, a);
  assert.equal(parts.custom, c);
  assert.deepEqual(normaliseOwnSteps([pos, c, a, row]).map((s) => s.k), ['row', 'line', 'line', 'pos']);
  assert.equal((normaliseOwnSteps([pos, c, a, row])[1] as typeof a).rows !== undefined, true);
  // a second step of a kind goes to `other`
  const extra = customLineStep({ actions: [H('river', 'bet')] })!;
  assert.deepEqual(splitOwnSteps([c, extra]).other, [extra]);
});

test('malformed editor models are dropped, the notation stays', () => {
  assert.equal(isActionRows({ streets: { flop: ['bet'] }, last: {} }), true);
  assert.equal(isActionRows({ streets: { flop: ['nope'] }, last: {} }), false);
  assert.equal(isActionRows({ streets: { flop: ['bet'] }, last: { flop: 1 } }), false);
  assert.equal(isActionRows({ streets: {}, last: {}, faced: ['posted_blind'] }), false);
  assert.equal(isLine(GATE), true);
  assert.equal(isLine({ actions: [{ id: 'x', street: 'flop', who: 'hero', a: 'jam' }] }), false);
  const bad = { k: 'line', dsl: 'flop: H:B', label: 'x', rows: { streets: 3 }, line: { actions: 'no' }, name: 7 } as unknown as Step;
  assert.deepEqual(sanitizeLineStep(bad), { k: 'line', dsl: 'flop: H:B', label: 'x' });
});
