/**
 * Review's "Who was at the tables", pure (docs/specs/FIELD.md §5.3; contract
 * lib/opponents/types.ts `FieldResponse`). Two field responses: the session (Review's session
 * General request) and the usual game (the Stats tab's request: the filter without the session).
 * The usual request counts the session's hands too, so "usual" here is that response minus the
 * session's: seats and hands both add up over hands, and the session's hands are part of the
 * usual's (the session narrows the same filter). Per type: field seats per hand of the target.
 * Tests: tests/table-mates.test.ts.
 */
import { fixed, grouped, handCount, plural } from '@/lib/format';
import type { FieldGroup, FieldResponse, TypeCohort } from '@/lib/opponents/types';
import { t, tc } from '@/lib/i18n';

/**
 * Per-hand difference between the session and the usual game worth saying: under it a pair drops
 * its "(usual …)" part (§5.3, §16.1). Not checked against Hand2Note: chosen.
 */
export const TABLE_MATES_MIN_DIFF = 0.3;

/** The three types, in the line's order (§5.3: regs, fish, no type). */
export const TABLE_MATES_TYPES: readonly TypeCohort[] = ['reg', 'fish', 'untyped'];

// The cohort words of the Field's composition (plural "Фиши", not the marker name "Фиш")
const TYPE_WORDS: Readonly<Record<TypeCohort, string>> = {
  reg: t('Regs'),
  fish: tc('cohort', 'Fish'),
  untyped: t('No type'),
};

/** Tooltip of the word "usual". */
export const USUAL_HINT = t('Usual: your hands of this filter outside this session.');

export interface TableMatesPair {
  type: TypeCohort;
  /** The pair's caption: "Regs per hand" first, then "Fish", "No type". */
  label: string;
  /** Seats of the type per hand of the session. */
  session: number;
  /** The same outside the session; null without usual hands. */
  usual: number | null;
  /** Whether the "(usual …)" part is said: the two differ by at least `TABLE_MATES_MIN_DIFF`. */
  showUsual: boolean;
}

export type TableMates =
  | {
      kind: 'cash';
      pairs: TableMatesPair[];
      /** Distinct opponents of the session. */
      names: number;
      sessionHands: number;
      /** The target's hands of the filter outside the session; null when unknown or none. */
      usualHands: number | null;
    }
  | {
      kind: 'tournament';
      names: number;
      sessionHands: number;
    };

function seatsOf(field: FieldResponse, key: 'all' | TypeCohort): FieldGroup | null {
  return field.groups.find((g) => g.key === key) ?? null;
}

/**
 * Field seats per type outside the session, and its hands: the usual response minus the session's.
 * Null when there are no such hands or the two don't nest (a negative count: the requests drifted
 * apart, e.g. new hands arrived between them).
 */
export function usualOutside(session: FieldResponse, usual: FieldResponse): { hands: number; seats: Record<TypeCohort, number> } | null {
  const hands = usual.hands - session.hands;
  if (!(hands > 0)) return null;
  const seats = {} as Record<TypeCohort, number>;
  for (const type of TABLE_MATES_TYPES) {
    const n = (seatsOf(usual, type)?.seats ?? 0) - (seatsOf(session, type)?.seats ?? 0);
    if (n < 0) return null;
    seats[type] = n;
  }
  return { hands, seats };
}

/** Two per-hand figures differ enough to say both (one decimal is what the line shows). */
export function differs(a: number, b: number): boolean {
  return Math.abs(a - b) + 1e-9 >= TABLE_MATES_MIN_DIFF;
}

/**
 * The block's numbers; null when there is nothing to say (the session has no hands or no field
 * seats). Tournaments: names and hands only (no types: the classification reads cash hands).
 * `usual` absent (still loading, or tournaments) leaves out the usual parts.
 */
export function tableMates(session: FieldResponse, usual?: FieldResponse | null): TableMates | null {
  const all = seatsOf(session, 'all');
  if (session.hands <= 0 || !all || all.seats <= 0) return null;
  if (session.session_type === 'tournament') {
    return { kind: 'tournament', names: all.players, sessionHands: session.hands };
  }
  const outside = usual ? usualOutside(session, usual) : null;
  const pairs = TABLE_MATES_TYPES.map((type, i): TableMatesPair => {
    const now = (seatsOf(session, type)?.seats ?? 0) / session.hands;
    const before = outside ? outside.seats[type] / outside.hands : null;
    return {
      type,
      label: i === 0 ? t('{type} per hand', { type: TYPE_WORDS[type] }) : TYPE_WORDS[type],
      session: now,
      usual: before,
      showUsual: before !== null && differs(now, before),
    };
  });
  return { kind: 'cash', pairs, names: all.players, sessionHands: session.hands, usualHands: outside?.hands ?? null };
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────

/** "2.9" */
export function perHandText(v: number): string {
  return fixed(v, 1);
}

/** "41 names" */
export function namesText(n: number): string {
  return `${grouped(n)} ${plural(n, 'name')}`;
}

/** "(usual 1.2)": the part the component wraps in the "usual" tooltip. */
export function usualPart(v: number): string {
  return t('(usual {n})', { n: perHandText(v) });
}

/**
 * The cash line as plain text: "Regs per hand 2.9 (usual 1.2) · Fish 1.7 (usual 0.6) · No type 0.4
 * · 41 names" (the component draws the same pieces with the tooltip).
 */
export function pairsText(m: Extract<TableMates, { kind: 'cash' }>): string {
  const pairs = m.pairs.map((p) => `${p.label} ${perHandText(p.session)}${p.showUsual && p.usual !== null ? ` ${usualPart(p.usual)}` : ''}`);
  return [...pairs, namesText(m.names)].join(' · ');
}

/** "This session: 2,187 hands" */
export function sessionSampleText(m: Pick<Extract<TableMates, { kind: 'cash' }>, 'sessionHands'>): string {
  return t('This session: {hands}', { hands: handCount(m.sessionHands, grouped) });
}

/** "usual: 222,433 hands"; null when the usual hands are not known (the component wraps it in the tooltip). */
export function usualSampleText(m: Pick<Extract<TableMates, { kind: 'cash' }>, 'usualHands'>): string | null {
  return m.usualHands === null ? null : t('usual: {hands}', { hands: handCount(m.usualHands, grouped) });
}

/** "This session: 2,187 hands · usual: 222,433 hands" (the usual part only when known). */
export function samplesText(m: Extract<TableMates, { kind: 'cash' }>): string {
  const usual = usualSampleText(m);
  return usual === null ? sessionSampleText(m) : `${sessionSampleText(m)} · ${usual}`;
}

/** Tournaments: "41 names at your tables · 312 hands". */
export function tournamentText(m: Extract<TableMates, { kind: 'tournament' }>): string {
  return t('{names} at your tables · {hands}', { names: namesText(m.names), hands: handCount(m.sessionHands, grouped) });
}
