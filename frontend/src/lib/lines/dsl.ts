/**
 * Line builder model -> H2N matcher row notation (backend/app/h2n/matcher.py docstring), plus the
 * readable labels and the checks the builder shows. Pure; no React.
 *
 *   toDsl(line)       "pre: H:R[3b,pos=BTN] > V1:C; flop: H:B > V1:R"
 *   rowsToDsl(rows)   filter-dialog Actions tab rows, e.g. flop Bet Call = "flop: H:B > V:R > H:C"
 *   describeLine      "3-Bet BTN → Villain calls → Flop: Bet → Villain raises"
 *   validateLine      normalised line + the reasons it can never match
 *   fromDsl           the inverse of toDsl for one-row-per-street notation (chips without a model)
 */
import { t } from '@/lib/i18n';
import type { Pos, Street } from '../reports/types';
import type { ActionRows, FacedPreflop, Line, LineAction, LineActionType, LineActor, RaiseKind, Relative, StreetRow } from './types';

export const LINE_STREETS: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];
export const LINE_POSITIONS: readonly Pos[] = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'];
/** Longest notation the backend takes (`LINE_MAX_LEN` in backend/app/reports/chain.py). */
export const LINE_MAX_LENGTH = 2000;
export const STREET_TITLE: Record<Street, string> = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };

const STREET_KEY: Record<Street, string> = { preflop: 'pre', flop: 'flop', turn: 'turn', river: 'river' };
const KEY_STREET: Record<string, Street> = { pre: 'preflop', preflop: 'preflop', flop: 'flop', turn: 'turn', river: 'river' };
type Letter = 'F' | 'X' | 'C' | 'B' | 'R';
const LETTER: Record<LineActionType, Letter> = { fold: 'F', check: 'X', call: 'C', bet: 'B', raise: 'R' };
const TYPE_OF: Record<Letter, LineActionType> = { F: 'fold', X: 'check', C: 'call', B: 'bet', R: 'raise' };

const streetIndex = (s: Street) => LINE_STREETS.indexOf(s);

/** Positions in table order without duplicates; all six (= any) or none give []. */
export function normalisePositions(pos: readonly Pos[] | undefined): Pos[] {
  if (!pos) return [];
  const out = LINE_POSITIONS.filter((p) => pos.includes(p));
  return out.length === LINE_POSITIONS.length ? [] : out;
}

// ── Line -> notation ─────────────────────────────────────────────────────────────────────────

export function actionToDsl(a: LineAction): string {
  const side = a.who === 'hero' ? 'H' : a.same !== false ? 'V1' : 'V';
  const flags: string[] = [];
  if (a.a === 'raise') {
    if (a.raise === 'open') flags.push('fr');
    else if (a.raise === '3bet' && a.street === 'preflop') flags.push('3b');
  }
  if (a.first) flags.push('first');
  if (a.last) flags.push('last');
  if (a.vsActive) flags.push(`${a.vsActive}l`);
  if (a.vsVpip) flags.push(`${a.vsVpip}v`);
  const pos = normalisePositions(a.pos);
  if (pos.length) flags.push(`pos=${pos.join('+')}`);
  if (a.size && SIZED.has(a.a)) flags.push(`amt=${a.size.lo}-${a.size.hi ?? ''}`);
  return `${side}:${LETTER[a.a]}${flags.length ? `[${flags.join(',')}]` : ''}`;
}

/** Action types with a size (Hand2Note shows the size ranges for VPIP actions). */
const SIZED: ReadonlySet<LineActionType> = new Set(['call', 'bet', 'raise']);

const RELATIVE_TEXT: Record<Relative, string> = { ip: 'IP', oop: 'OOP' };

/** "2-5 bb", "2+ bb", "up to 5 bb" (a size range in bb). */
export function sizeLabel(size: { lo: number; hi: number | null }): string {
  if (size.hi == null) return `${size.lo}+ bb`;
  if (size.lo <= 0) return t('up to {hi} bb', { hi: size.hi });
  return size.lo === size.hi ? `${size.lo} bb` : `${size.lo}-${size.hi} bb`;
}

/** The extra conditions of an action as text: "2-5 bb, IP to VPIPed"; '' when none. */
function extrasText(a: LineAction): string {
  const out: string[] = [];
  if (a.size && SIZED.has(a.a)) out.push(sizeLabel(a.size));
  if (a.vsVpip) out.push(t('{rel} to VPIPed', { rel: RELATIVE_TEXT[a.vsVpip] }));
  if (a.vsActive) out.push(t('{rel} to active', { rel: RELATIVE_TEXT[a.vsActive] }));
  return out.join(', ');
}

/** Streets in order pre / flop / turn / river; a street without actions is left out. */
export function toDsl(line: Line): string {
  const parts: string[] = [];
  for (const street of LINE_STREETS) {
    const acts = line.actions.filter((a) => a.street === street);
    if (acts.length) parts.push(`${STREET_KEY[street]}: ${acts.map(actionToDsl).join(' > ')}`);
  }
  return parts.join('; ');
}

// ── Actions tab rows ────────────────────────────────────────────────────────────────────────

interface Tok { hero: boolean; t: Letter; flags: string[] }

/** Hero's whole action on a street: first action, then (villain raise / bet, hero's answer). */
const ROW_DEF: Record<StreetRow, { first: Letter; then?: Letter }> = {
  raise: { first: 'R' }, raise_fold: { first: 'R', then: 'F' }, raise_call: { first: 'R', then: 'C' }, raise_raise: { first: 'R', then: 'R' },
  fold: { first: 'F' },
  call: { first: 'C' }, call_fold: { first: 'C', then: 'F' }, call_call: { first: 'C', then: 'C' }, call_raise: { first: 'C', then: 'R' },
  bet: { first: 'B' }, bet_fold: { first: 'B', then: 'F' }, bet_call: { first: 'B', then: 'C' }, bet_raise: { first: 'B', then: 'R' },
  check: { first: 'X' }, check_fold: { first: 'X', then: 'F' }, check_call: { first: 'X', then: 'C' }, check_raise: { first: 'X', then: 'R' },
};

/** Canonical row order (the Actions tab's columns, top to bottom, left to right). */
export const ROW_ORDER: readonly StreetRow[] = [
  'raise', 'raise_fold', 'raise_call', 'raise_raise', 'fold',
  'call', 'call_fold', 'call_call', 'call_raise',
  'bet', 'bet_fold', 'bet_call', 'bet_raise',
  'check', 'check_fold', 'check_call', 'check_raise',
];

/**
 * Order of the row names in a street chip (differs from `ROW_ORDER`): the single actions first,
 * then the two-action rows grouped by their first action, each group's answers as fold, call,
 * raise. Preflop has no bet and no check-then rows, and lists its raise rows before its call rows.
 */
const CHIP_SINGLES: Record<'pre' | 'post', readonly StreetRow[]> = {
  pre: ['fold', 'call', 'raise', 'check'],
  post: ['fold', 'call', 'raise', 'check', 'bet'],
};
const CHIP_FOLLOWED: Record<'pre' | 'post', readonly ('bet' | 'check' | 'call' | 'raise')[]> = {
  pre: ['raise', 'call'],
  post: ['bet', 'check', 'call', 'raise'],
};
const chipOrderFor = (kind: 'pre' | 'post'): readonly StreetRow[] => [
  ...CHIP_SINGLES[kind],
  ...CHIP_FOLLOWED[kind].flatMap((first) => (['fold', 'call', 'raise'] as const).map((answer) => `${first}_${answer}` as StreetRow)),
];
const CHIP_ROW_ORDER: Record<'pre' | 'post', readonly StreetRow[]> = { pre: chipOrderFor('pre'), post: chipOrderFor('post') };

export const ROW_LABEL: Record<StreetRow, string> = {
  raise: t('Raise'), raise_fold: t('Raise Fold'), raise_call: t('Raise Call'), raise_raise: t('Raise Raise'), fold: t('Fold'),
  call: t('Call'), call_fold: t('Call Fold'), call_call: t('Call Call'), call_raise: t('Call Raise'),
  bet: t('Bet'), bet_fold: t('Bet Fold'), bet_call: t('Bet Call'), bet_raise: t('Bet Raise'),
  check: t('Check'), check_fold: t('Check Fold'), check_call: t('Check Call'), check_raise: t('Check Raise'),
};

/** Rows a street can have: preflop has no bets, and its only check is the big blind's (no check_*). */
export function rowAllowed(street: Street, row: StreetRow): boolean {
  if (street !== 'preflop') return true;
  return !row.startsWith('bet') && (row === 'check' || !row.startsWith('check'));
}

function rowToks(row: StreetRow, street: Street): Tok[] {
  const d = ROW_DEF[row];
  // Hero's whole action on the street: his first action is `first`, his final one `last`. The
  // villain's bet/raise may come after other players' calls (`skipc`), and hero's answer after
  // any other players' actions (`skipa`), so multiway spots match too (matcher.py docstring).
  const out: Tok[] = [{ hero: true, t: d.first, flags: ['first'] }];
  if (d.then) out.push({ hero: false, t: d.first === 'X' ? 'B' : 'R', flags: ['skipc'] }, { hero: true, t: d.then, flags: ['skipa'] });
  // Hand2Note counts a row by hero's first action, and a pair row by his first two actions,
  // whatever follows:
  // "Raise" also matches Raise Call hands, and on the flop, turn and river "Check Raise" also
  // matches check, raise, call of a 3-bet. Only the preflop pair rows ending in a call or raise
  // are exact: they also require it to be hero's last action on the
  // street; the postflop ones don't. A fold is always hero's last action. The "last action" box (withLast)
  // makes any row exact.
  return withLast(out, (d.then !== undefined && street === 'preflop') || d.first === 'F' || d.then === 'F');
}

function tokToDsl(t: Tok): string {
  return `${t.hero ? 'H' : 'V'}:${t.t}${t.flags.length ? `[${t.flags.join(',')}]` : ''}`;
}

function withLast(toks: Tok[], last: boolean): Tok[] {
  if (!last) return toks;
  let i = toks.length - 1;
  while (i >= 0 && !toks[i].hero) i--;
  return toks.map((t, j) => (j === i && !t.flags.includes('last') ? { ...t, flags: [...t.flags, 'last'] } : t));
}

const v = (t: Letter, ...flags: string[]): Tok => ({ hero: false, t, flags });
const h = (t: Letter, ...flags: string[]): Tok => ({ hero: true, t, flags });

/**
 * A Faced Preflop situation hero meets after his own raise (Hand2Note's 3-Bet / 4-Bet / 5-Bet:
 * hero opens the street with a raise and a villain re-raises, and so on). `head` runs up to
 * hero's first raise, `tail` from it to the raise he faces; hero's answer to it is his second
 * preflop action for 3-Bet and 4-Bet (a pair row's second action) and his third for 5-Bet,
 * which no row describes.
 */
interface Reraise { head: Tok[]; tail: Tok[]; answer: boolean }

interface FacedDef { id: FacedPreflop; label: string; prefixes: Tok[][]; check: boolean; reraise?: Reraise }

/**
 * Faced preflop situations the matcher can express. In front of hero's first preflop action:
 * villain actions (between two filter actions only folds may be skipped, so a prefix fixes the
 * whole action in front of hero); `unopened` instead puts `open` (first VPIP action of the
 * street) on hero's first action, which only a raise or a call can carry: folds and checks in an
 * unopened pot cannot be selected. 3-Bet / 4-Bet / 5-Bet: hero's own raise and the re-raise he
 * faces (`reraise`). Not offered: Posted Blind (Hand2Note's Actions tab has no row for a blind
 * posted out of turn either, and that post is not parsed) and
 * Open Raise All-in (the matcher has no all-in flag on a villain action).
 */
export const FACED_PREFLOP: readonly FacedDef[] = [
  { id: 'unopened', label: 'Unopened', prefixes: [[]], check: false },
  { id: 'one_limp', label: 'One Limp', prefixes: [[v('C', 'open')]], check: true },
  { id: 'two_plus_limps', label: '2+ Limps', prefixes: [[v('C', 'limp'), v('C')]], check: true },
  { id: 'limp_raise', label: '1 Limp and Raise', prefixes: [[v('C', 'open'), v('R')]], check: false },
  { id: 'open_raise', label: 'Open Raise', prefixes: [[v('R', 'open')]], check: false },
  { id: 'open_3bet', label: 'Open Raise and 3-Bet', prefixes: [[v('R', 'open'), v('R')]], check: false },
  { id: 'raise_call', label: '1 Raise and 1 Call', prefixes: [[v('R', 'open'), v('C')]], check: false },
  {
    id: 'raise_calls', label: '1 Raise and 2 or 3 Calls',
    prefixes: [[v('R', 'open'), v('C'), v('C')], [v('R', 'open'), v('C'), v('C'), v('C')]], check: false,
  },
  { id: 'three_bet', label: '3-Bet', prefixes: [], check: false, reraise: { head: [], tail: [v('R')], answer: true } },
  { id: 'four_bet', label: '4-Bet', prefixes: [], check: false, reraise: { head: [v('R', 'open')], tail: [v('R')], answer: true } },
  { id: 'five_bet', label: '5-Bet', prefixes: [], check: false, reraise: { head: [], tail: [v('R'), h('R'), v('R')], answer: false } },
];

/**
 * Order of the Faced names in the chip text, as Hand2Note's chip lists them: 1 Limp and Raise
 * comes after 5-Bet (and after Open Raise All-in, which we don't offer). The Actions tab grid
 * keeps the FACED_PREFLOP columns.
 */
const FACED_CHIP_ORDER: readonly FacedPreflop[] = [
  'unopened', 'one_limp', 'two_plus_limps', 'open_raise', 'open_3bet', 'raise_call', 'raise_calls',
  'three_bet', 'four_bet', 'five_bet', 'limp_raise',
];

export const FACED_LABEL = Object.fromEntries(FACED_PREFLOP.map((f) => [f.id, f.label])) as Record<FacedPreflop, string>;

function streetRows(rows: ActionRows, street: Street): StreetRow[] {
  const set = rows.streets[street] ?? [];
  return ROW_ORDER.filter((r) => set.includes(r) && rowAllowed(street, r));
}

function facedList(rows: ActionRows): FacedPreflop[] {
  const set = rows.faced ?? [];
  return FACED_PREFLOP.filter((f) => set.includes(f.id)).map((f) => f.id);
}

/** Generic "hero's first preflop action" when only Faced Preflop is set. */
const ANY_FIRST: Letter[] = ['F', 'X', 'C', 'R'];

/**
 * Notation rows of a 3-Bet / 4-Bet / 5-Bet pick with the chosen preflop rows. Hero's first
 * action is the raise, so only Raise rows combine: Raise alone (or no row) gives the situation
 * itself, a Raise pair row adds hero's answer to the re-raise (3-Bet, 4-Bet). Ours differ from
 * Hand2Note on the single Raise row: there Faced 4-Bet + Raise selects no hand; here the row is
 * hero's first raise, as the row means on its own.
 */
function reraiseRows(def: Reraise, rows: ActionRows): Tok[][] {
  const chosen = streetRows(rows, 'preflop');
  const last = rows.last.preflop === true;
  const raise = h('R', 'first', ...(def.head.length ? [] : ['open']));
  const out: Tok[][] = [];
  if (!chosen.length || chosen.includes('raise')) {
    // the "last action" box on Raise: hero never acts again, possible only when nothing follows his raise
    if (!(chosen.length && last && def.tail.some((t) => t.hero))) {
      const first = chosen.length && last ? { ...raise, flags: [...raise.flags, 'last'] } : raise;
      out.push([...def.head, first, ...def.tail]);
    }
  }
  if (def.answer) {
    for (const r of chosen) {
      const d = ROW_DEF[r];
      if (d.first !== 'R' || !d.then) continue;
      // the re-raise comes right after hero's raise (folds only: a call in between makes it a
      // squeeze, Hand2Note's own situation); hero's answer as in the pair row
      const answer = rowToks(r, 'preflop')[2];
      out.push([...def.head, raise, ...def.tail, answer]);
    }
  }
  return out;
}

/** Notation rows of one Faced Preflop situation with the chosen preflop rows ([] = none expressible). */
function facedRows(id: FacedPreflop, rows: ActionRows): string[] {
  const def = FACED_PREFLOP.find((f) => f.id === id)!;
  if (def.reraise) return reraiseRows(def.reraise, rows).map((toks) => toks.map(tokToDsl).join(' > '));
  const out: string[] = [];
  for (const toks of preflopBase(rows)) {
    let row = toks;
    if (id === 'unopened') {
      if (row[0].t !== 'R' && row[0].t !== 'C') continue;
      row = [{ ...row[0], flags: [...row[0].flags, 'open'] }, ...row.slice(1)];
    } else if (row[0].t === 'X' && !def.check) {
      continue; // nobody can check after a raise
    }
    for (const prefix of def.prefixes) out.push([...prefix, ...row].map(tokToDsl).join(' > '));
  }
  return out;
}

function preflopBase(rows: ActionRows): Tok[][] {
  const chosen = streetRows(rows, 'preflop');
  const last = rows.last.preflop === true;
  return chosen.length ? chosen.map((r) => withLast(rowToks(r, 'preflop'), last)) : ANY_FIRST.map((t): Tok[] => [h(t, 'first')]);
}

function preflopPart(rows: ActionRows): string[] {
  const faced = facedList(rows);
  if (!faced.length) return streetRows(rows, 'preflop').length ? preflopBase(rows).map((toks) => toks.map(tokToDsl).join(' > ')) : [];
  return [...new Set(faced.flatMap((id) => facedRows(id, rows)))];
}

/** Selected Faced Preflop situations that no selected preflop row can be expressed in. */
function emptyFaced(rows: ActionRows): FacedPreflop[] {
  return facedList(rows).filter((id) => facedRows(id, rows).length === 0);
}

/** Why the Actions tab selection cannot be turned into a filter (empty = fine). */
export function rowsIssues(rows: ActionRows): string[] {
  return emptyFaced(rows).map((id) => t('Faced {name} cannot be combined with the selected preflop actions: nothing is left to match.', { name: FACED_LABEL[id] }));
}

/**
 * The rows of one street (preflop: with Faced Preflop) as notation rows; [] = no filter there.
 * Our rule (not checked against Hand2Note: chosen): a flop or turn single row is hero's whole
 * action there when a later street has rows, so flop Bet + turn Bet does not match flop Bet Call
 * hands; pair rows stay as they are. Every pick is taken on its own, so with Bet and Bet Call
 * both picked a Bet Fold hand does not match, as with a single Bet pick.
 */
export function streetRowsDsl(rows: ActionRows, street: Street): string[] {
  if (street === 'preflop') return preflopPart(rows);
  const last = rows.last[street] === true;
  const i = streetIndex(street);
  const later = street !== 'river' && LINE_STREETS.slice(i + 1).some((s) => streetRows(rows, s).length > 0);
  return streetRows(rows, street).map((r) => withLast(rowToks(r, street), last || (later && !ROW_DEF[r].then)).map(tokToDsl).join(' > '));
}

/** Rows of a street OR'd (" | "), streets AND'd ("; "); '' when nothing is selected. */
export function rowsToDsl(rows: ActionRows): string {
  const parts: string[] = [];
  for (const street of LINE_STREETS) {
    const r = streetRowsDsl(rows, street);
    if (r.length) parts.push(`${STREET_KEY[street]}: ${r.join(' | ')}`);
  }
  return parts.join('; ');
}

export const EMPTY_ROWS: ActionRows = { streets: {}, last: {} };

/** Canonical copy: known rows in order, empty streets and unchecked flags dropped. */
export function cleanRows(rows: ActionRows): ActionRows {
  const out: ActionRows = { streets: {}, last: {} };
  for (const street of LINE_STREETS) {
    const r = streetRows(rows, street);
    if (r.length) out.streets[street] = r;
    if (rows.last[street] === true) out.last[street] = true;
  }
  const faced = facedList(rows);
  if (faced.length) out.faced = faced;
  return out;
}

/** Street has a selection (its inner-tab dot). */
export function streetHasRows(rows: ActionRows, street: Street): boolean {
  return streetRows(rows, street).length > 0 || (street === 'preflop' && facedList(rows).length > 0);
}

function chipRowNames(street: Street, picked: readonly StreetRow[]): string {
  const order = CHIP_ROW_ORDER[street === 'preflop' ? 'pre' : 'post'];
  return order.filter((r) => picked.includes(r)).map((r) => ROW_LABEL[r]).join(', ');
}

/** A part of the Actions tab selection with its own chip: the Faced Preflop situations or one street's rows. */
export type RowsPart = 'faced' | Street;

/**
 * Hand2Note's Actions tab chips: "Faced Open Raise", "Preflop: Raise, Call
 * Fold", then one per postflop street ("Flop: Bet Call"). Ours add " (last)" to a street whose
 * "last action" box is checked: Hand2Note's chips don't show that box (the "last action" box has
 * no chip), so its chip text alone doesn't tell the two filters apart.
 */
export function describeRowParts(rows: ActionRows): { part: RowsPart; text: string }[] {
  const parts: { part: RowsPart; text: string }[] = [];
  const empty = emptyFaced(rows);
  const faced = facedList(rows).filter((f) => !empty.includes(f));
  if (faced.length) parts.push({ part: 'faced', text: t('Faced {names}', { names: FACED_CHIP_ORDER.filter((f) => faced.includes(f)).map((f) => FACED_LABEL[f]).join(', ') }) });
  for (const street of LINE_STREETS) {
    const r = streetRows(rows, street);
    if (r.length) parts.push({ part: street, text: `${STREET_TITLE[street]}: ${chipRowNames(street, r)}${rows.last[street] ? ` (${t('last')})` : ''}` });
  }
  return parts;
}

/** The rows without one part (its street's rows and "last" box, or the Faced Preflop situations). */
export function rowsWithoutPart(rows: ActionRows, part: RowsPart): ActionRows {
  if (part === 'faced') return { streets: { ...rows.streets }, last: { ...rows.last } };
  const streets = { ...rows.streets };
  const last = { ...rows.last };
  delete streets[part];
  delete last[part];
  return rows.faced ? { streets, last, faced: [...rows.faced] } : { streets, last };
}

/** Chip text: "Faced Open Raise · Preflop: Raise, Call Fold · Flop: Bet Call (last)". */
export function describeRows(rows: ActionRows): string {
  return describeRowParts(rows).map((p) => p.text).join(' · ');
}

// ── Labels ──────────────────────────────────────────────────────────────────────────────────

const VILLAIN_VERB: Record<LineActionType, string> = { fold: t('folds'), check: t('checks'), call: t('calls'), bet: t('bets'), raise: t('raises') };
const HERO_NOUN: Record<LineActionType, string> = { fold: t('Fold'), check: t('Check'), call: t('Call'), bet: t('Bet'), raise: t('Raise') };

export function raiseKindLabel(kind: RaiseKind | undefined, street: Street): string {
  if (kind === 'open') return t('First Raise');
  if (kind === '3bet' && street === 'preflop') return '3-Bet';
  return t('Raise');
}

/** "Hero" / "Villain" / "Any villain" (a villain action not bound to the line's villain). */
export function actorLabel(who: LineActor, same: boolean | undefined): string {
  return who === 'hero' ? t('Hero') : same === false ? t('Any villain') : t('Villain');
}

function describeAction(line: Line, i: number): string {
  const a = line.actions[i];
  const pos = normalisePositions(a.pos).join('/');
  const extras = extrasText(a);
  const tail = `${extras ? ` ${extras}` : ''}${orderText(a)}`;
  if (a.who === 'hero') {
    const noun = a.a === 'raise' ? raiseKindLabel(a.raise, a.street) : HERO_NOUN[a.a];
    return `${noun}${pos ? ` ${pos}` : ''}${tail}`;
  }
  return `${actorLabel('villain', a.same)}${pos ? ` ${pos}` : ''} ${actionVerb(a)}${tail}`;
}

/** "raises", "raises first", "3-bets", "calls", ... */
export function actionVerb(a: Pick<LineAction, 'a' | 'raise' | 'street'>): string {
  if (a.a === 'raise' && a.raise === 'open') return t('raises first');
  if (a.a === 'raise' && a.raise === '3bet' && a.street === 'preflop') return t('3-bets');
  return VILLAIN_VERB[a.a];
}

/** " (first)", " (last)", " (first, last)": the player's first / last action on the street; '' when neither. */
function orderText(a: LineAction): string {
  const w = [a.first ? t('first') : '', a.last ? t('last') : ''].filter(Boolean);
  return w.length ? ` (${w.join(', ')})` : '';
}

/** Builder chip text: "Hero BTN 3-bets", "Villain calls", "Any villain checks (last)". */
export function actionChipLabel(a: LineAction): string {
  const pos = normalisePositions(a.pos).join('/');
  const extras = extrasText(a);
  return `${actorLabel(a.who, a.same)}${pos ? ` ${pos}` : ''} ${actionVerb(a)}${extras ? ` ${extras}` : ''}${orderText(a)}`;
}

/** "3-Bet BTN → Villain calls → Flop: Bet → Villain raises"; '' for an empty line. */
export function describeLine(line: Line): string {
  const ordered = sortByStreet(line);
  const out: string[] = [];
  let street: Street | null = null;
  ordered.actions.forEach((a, i) => {
    const text = describeAction(ordered, i);
    out.push(a.street !== street && a.street !== 'preflop' ? `${STREET_TITLE[a.street]}: ${text}` : text);
    street = a.street;
  });
  return out.join(' → ');
}

// ── Checks ──────────────────────────────────────────────────────────────────────────────────

function sortByStreet(line: Line): Line {
  return { actions: [...line.actions].sort((a, b) => streetIndex(a.street) - streetIndex(b.street)) };
}

function normaliseAction(a: LineAction): LineAction {
  const out: LineAction = { id: a.id, street: a.street, who: a.who, a: a.a };
  if (a.a === 'raise' && (a.raise === 'open' || (a.raise === '3bet' && a.street === 'preflop'))) out.raise = a.raise;
  let pos = normalisePositions(a.pos);
  // Preflop only the big blind can check
  if (a.street === 'preflop' && a.a === 'check') pos = ['BB'];
  if (pos.length) out.pos = pos;
  if (a.who === 'villain') out.same = a.same !== false;
  if (a.first) out.first = true;
  if (a.last) out.last = true;
  if (a.vsVpip) out.vsVpip = a.vsVpip;
  if (a.vsActive) out.vsActive = a.vsActive;
  if (a.size && SIZED.has(a.a) && (a.size.lo > 0 || a.size.hi != null)) out.size = { lo: a.size.lo, hi: a.size.hi };
  return out;
}

export interface LineCheck {
  /** Normalised: street order, raise kind only where it means something, positions in table order. */
  line: Line;
  /** Why the line can never match (empty = OK). */
  errors: string[];
}

function sameActor(a: LineAction, b: LineAction): boolean {
  if (a.who !== b.who) return false;
  return a.who === 'hero' || (a.same !== false && b.same !== false);
}

const actorName = (a: LineAction) => (a.who === 'hero' ? t('Hero') : t('The villain'));

export function validateLine(line: Line): LineCheck {
  const norm = { actions: sortByStreet(line).actions.map(normaliseAction) };
  const errors: string[] = [];
  if (!norm.actions.length) errors.push(t('Add at least one action.'));
  // An actor that folded cannot act later (hero; the bound villain V1 across streets)
  let heroFolded = false;
  let villainFolded = false;
  for (const a of norm.actions) {
    const bound = a.who === 'hero' ? heroFolded : a.same !== false && villainFolded;
    if (bound) errors.push(t('{actor} folded earlier and cannot act again.', { actor: actorName(a) }));
    if (a.a === 'fold') {
      if (a.who === 'hero') heroFolded = true;
      else if (a.same !== false) villainFolded = true;
    }
  }
  for (const street of LINE_STREETS) {
    const acts = norm.actions.filter((a) => a.street === street);
    const title = STREET_TITLE[street];
    let raises = 0;
    let aggressed = false;
    acts.forEach((a, i) => {
      if (street === 'preflop' && a.a === 'bet') errors.push(t('Preflop has no bets: use a raise.'));
      if (a.a === 'check' && aggressed) errors.push((street === 'preflop' ? t('{title}: nobody can check after a raise.', { title }) : t('{title}: nobody can check after a bet.', { title })));
      if (a.a === 'bet' && aggressed && street !== 'preflop') errors.push(t('{title}: a bet after a bet is a raise.', { title }));
      if (a.a === 'raise' && a.raise === 'open' && raises > 0) errors.push(t('{title}: {kind} has to be the first raise.', { title, kind: raiseKindLabel('open', street) }));
      if (a.a === 'raise' && a.raise === '3bet' && raises > 1) errors.push(t('{title}: a 3-bet comes right after the first raise.', { title }));
      const prev = acts[i - 1];
      if (prev && sameActor(prev, a)) errors.push(t("{title}: {actor} acts twice in a row; add the other player's action between.", { title, actor: actorName(a) }));
      const earlierLast = acts.slice(0, i).find((x) => x.last && sameActor(x, a));
      if (earlierLast) errors.push(t('{title}: {actor} acts again after an action marked last.', { title, actor: actorName(a) }));
      if (a.first && acts.slice(0, i).some((x) => sameActor(x, a))) errors.push(t('{title}: {actor} acted earlier on this street, so this cannot be the first action.', { title, actor: actorName(a) }));
      if (a.a === 'raise') raises++;
      if (a.a === 'bet' || a.a === 'raise') aggressed = true;
    });
  }
  // The matcher counts the opportunities of the line's last action by swapping its type, which a
  // bet or raise size has no rule for (backend app/h2n/matcher.py _alternatives): not supported there
  const lastAct = norm.actions[norm.actions.length - 1];
  if (lastAct?.size && (lastAct.a === 'bet' || lastAct.a === 'raise')) {
    errors.push((lastAct.a === 'bet' ? t("A size on the line's last bet is not supported: put it on an earlier action or a call.") : t("A size on the line's last raise is not supported: put it on an earlier action or a call.")));
  }
  return { line: norm, errors: [...new Set(errors)] };
}

// ── Notation -> line ────────────────────────────────────────────────────────────────────────

let seq = 0;

/** Stable UI key for a new action. */
export function newActionId(): string {
  seq += 1;
  return `a${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/**
 * Parse notation that `toDsl` can produce (one row per street, flags fr / 3b / first / last / pos= /
 * ipv / oopv / ipl / oopl / amt=).
 * Anything else (several rows, other flags) gives null: the builder cannot show it.
 */
export function fromDsl(dsl: string): Line | null {
  const actions: LineAction[] = [];
  let lastStreet = -1;
  const chunks = dsl.split(';').map((c) => c.trim()).filter(Boolean);
  if (!chunks.length) return null;
  for (const chunk of chunks) {
    const colon = chunk.indexOf(':');
    if (colon < 0) return null;
    const street = KEY_STREET[chunk.slice(0, colon).trim()];
    if (!street || streetIndex(street) <= lastStreet) return null;
    lastStreet = streetIndex(street);
    const body = chunk.slice(colon + 1);
    if (body.includes('|')) return null;
    for (const raw of body.split('>')) {
      const m = /^\s*(H|V1|V):([FXCBR])(?:\[([^\]]*)\])?\s*$/.exec(raw);
      if (!m) return null;
      const a: LineAction = { id: newActionId(), street, who: m[1] === 'H' ? 'hero' : 'villain', a: TYPE_OF[m[2] as Letter] };
      if (a.who === 'villain') a.same = m[1] === 'V1';
      for (const word of (m[3] ?? '').split(',').map((w) => w.trim()).filter(Boolean)) {
        if (word === 'fr' && a.a === 'raise') a.raise = 'open';
        else if (word === '3b' && a.a === 'raise') a.raise = '3bet';
        else if (word === 'first') a.first = true;
        else if (word === 'last') a.last = true;
        else if (word === 'ipv' || word === 'oopv') a.vsVpip = word === 'ipv' ? 'ip' : 'oop';
        else if (word === 'ipl' || word === 'oopl') a.vsActive = word === 'ipl' ? 'ip' : 'oop';
        else if (word.startsWith('amt=')) {
          const [lo, hi] = word.slice(4).split('-');
          const l = Number(lo);
          const h = hi === undefined || hi === '' ? null : Number(hi);
          if (!Number.isFinite(l) || l < 0 || (h !== null && (!Number.isFinite(h) || h < l))) return null;
          a.size = { lo: l, hi: h };
        }
        else if (word.startsWith('pos=')) {
          const ps = word.slice(4).split('+');
          if (!ps.every((p) => (LINE_POSITIONS as readonly string[]).includes(p))) return null;
          a.pos = ps as Pos[];
        } else return null;
      }
      actions.push(a);
    }
  }
  return { actions };
}
