/**
 * The filter's situation as a path of map nodes (docs/specs/MODERN-UI.md "Spots" › "The path"): the
 * steps of one spot-map node (a `pot` step with its `pos` / `stack` / `vs` levels, or a hand-start
 * `faced` with its levels) are one part with one short name ("SRP · Raiser · IP · BTN vs BB"), each
 * street's line one part ("Flop x·B"), any other step its own part. The filter bar draws a part as
 * one pill, the Spots card draws the parts as its crumbs and names itself by the last one, so the
 * path reads the same, once, everywhere. The words behind a short name are its `title` (a tooltip).
 *
 * A part's × cuts the filter back to just before it (`partCut`, the filter's `truncateTo`): the
 * node's steps and everything after them go, so no level is left hanging without the node it
 * belongs to. Not checked against Hand2Note: our own.
 *
 * Pure; tests in tests/spots-path.test.ts.
 */
import { st, t } from '@/lib/i18n';
import type { Step, Street } from '@/lib/reports/types';
import { isScopeStep, isSpotStep, isStartFaced } from '@/lib/modern/filter';
import { slineLabel, stepChips, stepLabel, type ChipPart } from '@/lib/reports/steps';
import { anchorKeys, treeAnchor } from '@/lib/spots/card';
import { pathLabel } from '@/lib/spots/decisions';
import { lineLetters, lineWords } from '@/lib/spots/lines';
import { plainSpotLabel } from '@/lib/spots/row';

export interface PathPart {
  /** `node`: a map node's levels; `line`: one street's line; `step`: any other step. */
  kind: 'node' | 'line' | 'step';
  /** The part's steps' indices in the filter's steps, in order. */
  indices: number[];
  /** The first and last of `indices`. */
  first: number;
  last: number;
  /** The short name: a crumb, a pill, the card's title. */
  label: string;
  /** The same in words, for the tooltip (equal to `label` where there is nothing to add). */
  title: string;
  /** The part's first step (a `step` part's only one). */
  step: Step;
  /**
   * A node's levels, the map's order (`node` parts of two levels or more): each one's names and the
   * filter's steps that stand on it, so the path can go up one level. The last is the node itself.
   */
  levels?: PartLevel[];
}

/** One level of a node part. */
export interface PartLevel {
  /** As the node's name writes it ("Raiser"). */
  short: string;
  /** As the map's row names it ("As raiser"). */
  long: string;
  /** Where `short` stands in the node's name (the name's order can differ from the map's). */
  order: number;
  /** The whole filter's steps at this level: the steps before the node, the node down to it, the scope. */
  steps: Step[];
}

const STREET_SHORT: Record<Street, string> = { preflop: t('Preflop'), flop: t('Flop'), turn: t('Turn'), river: t('River') };

/** Pot types: short (several levels), and as the map's row names them (one level). */
const POT_SHORT: Record<string, string> = {
  no_flop: t('No flop'), limped: t('Limped'), single_raised: t('SRP'), three_bet: t('3-bet'), four_bet_plus: t('4-bet+'),
};
const POT_LONG: Record<string, string> = {
  no_flop: t('No flop'), limped: t('Limped pot'), single_raised: t('Single-raised pot'), three_bet: t('3-bet pot'), four_bet_plus: t('4-bet+ pot'),
};
/** A pot type's short name ("SRP"); the key itself for one it doesn't know. */
export const potShortName = (key: string): string => POT_SHORT[key] ?? key;
/** A street's name ("Flop"). */
export const streetName = (street: Street): string => STREET_SHORT[street];
const ROLE_SHORT: Record<string, string> = { raiser: t('Raiser'), caller: t('Caller') };
const ROLE_LONG: Record<string, string> = { raiser: t('As raiser'), caller: t('As caller') };
const PLACE_SHORT: Record<string, string> = { ip: t('IP'), oop: t('OOP'), middle: t('Between') };
const PLACE_LONG: Record<string, string> = { ip: t('In position'), oop: t('Out of position'), middle: t('Between players') };
const VS_SHORT: Record<string, string> = { fish: t('Fish'), regs: t('Regs') };

/** Seats as the map names them: the heads-up blinds as SB, BB. */
const seat = (pos: string) => (pos === 'SBHU' ? 'SB' : pos === 'BBHU' ? 'BB' : pos);

type PotStep = Extract<Step, { k: 'pot' }>;
/** The `pot` step's fields a level holds (`players` with its `opp`). */
type PotField = 'role' | 'place' | 'players';

/**
 * One level of a map node, as the map adds them: its short name, its long one (a node of one level,
 * a crumb), where the short name stands in the node's name (`order`), and what it holds: `pot`
 * fields and whole steps (indices in the node's steps).
 */
interface NodeLevel {
  short: string;
  long: string;
  order: number;
  fields: PotField[];
  steps: number[];
}

/**
 * A map node's levels in the map's order (the filter's: a `pot` step's role, then place, then the
 * pair or multiway, then the steps after it). Null when the steps aren't one node's (several pot
 * types, several seats). The name puts the own seat first on a hand-start node: "BB · vs Open Raise
 * · from BTN" (you sit in the big blind and face one open raise), not "Open Raise · BB", which reads
 * as the big blind opening.
 */
function nodeLevels(rest: readonly Step[]): NodeLevel[] | null {
  const pot = rest.find((s): s is PotStep => s.k === 'pot');
  const faced = rest.some((s) => s.k === 'faced');
  const ownSeat = rest.some((s) => s.k === 'pos');
  const out: NodeLevel[] = [];
  const add = (short: string, long: string, at: { fields?: PotField[]; steps?: number[]; order?: number }) => {
    out.push({ short, long, order: at.order ?? out.length, fields: at.fields ?? [], steps: at.steps ?? [] });
  };
  for (const [i, s] of rest.entries()) {
    switch (s.k) {
      case 'faced': {
        const name = pathLabel(s, (x) => st(stepLabel(x)));
        // after the own seat in the name: the situation you face
        add(ownSeat ? t('vs {spot}', { spot: name }) : name, name, { steps: [i], order: ownSeat ? 1.5 : undefined });
        break;
      }
      case 'pot': {
        const key = s.v[0];
        add(POT_SHORT[key] ?? key, POT_LONG[key] ?? key, { steps: [i] });
        if (s.role) add(ROLE_SHORT[s.role], ROLE_LONG[s.role], { fields: ['role'] });
        if (s.place) add(PLACE_SHORT[s.place], PLACE_LONG[s.place], { fields: ['place'] });
        if (s.players === 'multiway') add(t('Multiway'), t('Multiway'), { fields: ['players'] });
        // heads-up against one seat without the own seat's step: the opponent alone
        else if (s.players === 'heads_up' && s.opp?.length && !ownSeat) {
          const vs = t('vs {pos}', { pos: s.opp.map(seat).join(', ') });
          add(vs, vs, { fields: ['players'] });
        }
        break;
      }
      case 'pos': {
        if (s.v.length !== 1) return null;
        const own = s.v.map(seat).join(', ');
        // the `pot` view's position pair: the own seat here, the opponent in the pot step
        const pair = pot?.players === 'heads_up' && !!pot.opp?.length;
        const text = pair ? t('{own} vs {opp}', { own, opp: (pot?.opp ?? []).map(seat).join(', ') }) : own;
        // a hand-start node names the own seat first
        add(text, text, { steps: [i], fields: pair ? ['players'] : [], order: faced ? 0.5 : undefined });
        break;
      }
      case 'raiser': {
        const pos = s.v.map(seat).join(', ');
        const text = faced ? t('from {pos}', { pos }) : t('vs {pos}', { pos });
        add(text, t('vs {pos}', { pos }), { steps: [i] });
        break;
      }
      case 'stack': {
        const text = stepLabel(s);
        add(text, text, { steps: [i] });
        break;
      }
      case 'vs':
        add(VS_SHORT[s.v] ?? s.v, stepLabel(s), { steps: [i] });
        break;
      default:
        return null;
    }
  }
  return out;
}

/** The levels' short names in the name's order. */
function named<T extends { order: number }>(levels: readonly T[]): T[] {
  return [...levels].sort((a, b) => a.order - b.order);
}

/**
 * A map node's short name from its steps (the anchor's steps without lines): "SRP · Raiser · IP ·
 * BTN vs BB"; one level alone keeps the map row's name ("Single-raised pot"). Null when the steps
 * aren't one node's.
 */
export function nodeShortLabel(rest: readonly Step[]): string | null {
  const levels = nodeLevels(rest);
  if (!levels || levels.length === 0) return null;
  return levels.length === 1 ? levels[0].long : named(levels).map((p) => p.short).join(' · ');
}

/**
 * The node's steps down to its level `upTo` (0 = the first): the `pot` step keeps the fields of
 * those levels (its label goes with any field it loses), later steps go.
 */
function stepsUpTo(rest: readonly Step[], levels: readonly NodeLevel[], upTo: number): (Step | null)[] {
  const held = levels.slice(0, upTo + 1);
  const fields = new Set(held.flatMap((l) => l.fields));
  const steps = new Set(held.flatMap((l) => l.steps));
  return rest.map((s, i) => {
    if (!steps.has(i)) return null;
    if (s.k !== 'pot') return s;
    const next: PotStep = { ...s };
    let lost = false;
    if (!fields.has('role') && next.role) { delete next.role; lost = true; }
    if (!fields.has('place') && next.place) { delete next.place; lost = true; }
    if (!fields.has('players') && (next.players || next.opp)) { delete next.players; delete next.opp; lost = true; }
    if (lost) delete (next as { label?: string }).label;
    return next;
  });
}

/**
 * One street's line as a short name: the street and the letters ("Flop x·B", "Turn 3+ X·b·C"),
 * the merged lines and a walk in words ("Flop: other lines (3)"). A line taken with whatever came
 * after it (a group's key, `xB*`) reads as its letters alone, never cut off with "…": the tooltip
 * (`lineTitle`) says the rest is in.
 */
export function lineShortLabel(step: Extract<Step, { k: 'sline' }>): string {
  if (step.v.length !== 1) return slineLabel(step);
  const letters = lineLetters(step.v[0].replace(/\*$/, ''), { multiway: true });
  return letters ? `${STREET_SHORT[step.street]} ${letters}` : slineLabel(step);
}

/** A street's line in words: its pill's words, then the actions one by one (and, for a group's key, what came after). */
export function lineTitle(step: Extract<Step, { k: 'sline' }>): string {
  const pill = slineLabel(step);
  if (step.v.length !== 1) return pill;
  const key = step.v[0];
  const words = lineWords(key, step.street);
  const text = words && words !== key ? `${pill}. ${words}` : pill;
  return key.endsWith('*') ? t('{line}, and whatever came after on the street', { line: text }) : text;
}

/**
 * The filter's situation as parts (every step but the scope's), in the filter's order: a map
 * node's steps as one part at its first step, each `sline` its own part, any other step its own. A
 * spot step past the node (a Next Actions row opened from its card) is a part after the node's.
 */
export function pathParts(steps: readonly Step[]): PathPart[] {
  // A spot deeper than a node (a Next Actions step after it) still starts at the node: read the
  // node off the steps before the first spot step that isn't its own
  const first = steps.findIndex(isSpotStep);
  const from = first >= 0 && isStartFaced(steps[first]) ? first + 1 : first;
  const later = from < 0 ? -1 : steps.findIndex((s, i) => i >= from && isSpotStep(s));
  const anchor = treeAnchor(later < 0 ? steps : steps.slice(0, later));
  const keys = anchor ? anchorKeys(anchor) : null;
  const nodeSteps: readonly Step[] = anchor && keys ? anchor.rest.filter((s) => s.k !== 'sline') : [];
  const levels = nodeSteps.length ? nodeLevels(nodeSteps) : null;
  const label = levels?.length ? nodeShortLabel(nodeSteps) : null;
  const nodeAt = new Set(label === null ? [] : nodeSteps.map((s) => steps.indexOf(s)));
  const nodeIndices = [...nodeAt].sort((a, b) => a - b);

  /** The whole filter at a node's level `j`: the node's steps cut down, the steps after it gone (the scope stays). */
  const atLevel = (j: number, last: number): Step[] => {
    const cut = stepsUpTo(nodeSteps, levels ?? [], j);
    return steps.flatMap((s, i) => {
      if (i > last) return isScopeStep(s) ? [s] : [];
      if (!nodeAt.has(i)) return [s];
      const kept = cut[nodeSteps.indexOf(s)];
      return kept ? [kept] : [];
    });
  };

  const out: PathPart[] = [];
  steps.forEach((step, index) => {
    if (isScopeStep(step)) return;
    if (nodeAt.has(index)) {
      if (index !== nodeIndices[0] || label === null || keys === null || levels === null) return;
      const words = plainSpotLabel(keys);
      const last = nodeIndices[nodeIndices.length - 1];
      out.push({
        kind: 'node', indices: nodeIndices, first: index, last,
        label, title: words || label, step,
        levels: levels.length > 1 ? levels.map((l, j) => ({ short: l.short, long: l.long, order: l.order, steps: atLevel(j, last) })) : undefined,
      });
      return;
    }
    if (step.k === 'sline' && label !== null) {
      out.push({ kind: 'line', indices: [index], first: index, last: index, label: lineShortLabel(step), title: lineTitle(step), step });
      return;
    }
    const text = pathLabel(step, stepLabel);
    out.push({ kind: 'step', indices: [index], first: index, last: index, label: text, title: text, step });
  });
  return out;
}

/**
 * Where the × of a node or line part cuts the filter (`truncateTo`): just before its first step, so
 * the part and everything after it go. A `step` part keeps the filter's own removal (`removeStep`).
 */
export function partCut(part: Pick<PathPart, 'first'>): number {
  return part.first - 1;
}

export interface PathCrumb {
  label: string;
  title: string;
  /** The filter step index to cut back to (`truncateTo`); -1 = All hands. */
  index: number;
  /** A node's upper level: the whole filter's steps there (they replace the filter's), instead of `index`. */
  steps?: Step[];
}

/** A node's levels as crumbs, down to (not including) level `upTo`: the first by the map row's name, the others short. */
function levelCrumbs(part: PathPart, upTo: number): PathCrumb[] {
  return (part.levels ?? []).slice(0, upTo).map((l, j) => ({
    label: j === 0 ? l.long : l.short,
    title: l.long,
    index: part.last,
    steps: l.steps,
  }));
}

/**
 * The card's crumbs: All hands, then every part before the last one (the card's own title), a
 * node's upper levels each a crumb of its own ("All hands › 3-bet pot › Raiser" over "3-bet · Raiser
 * · Between"), so the path goes up one level at a time.
 */
export function partCrumbs(parts: readonly PathPart[]): PathCrumb[] {
  if (parts.length === 0) return [];
  const own = parts[parts.length - 1];
  return [
    { label: t('All hands'), title: t('All hands'), index: -1 },
    ...parts.slice(0, -1).flatMap((p): PathCrumb[] => [
      ...levelCrumbs(p, (p.levels?.length ?? 1) - 1),
      { label: p.label, title: p.title, index: p.last },
    ]),
    ...levelCrumbs(own, (own.levels?.length ?? 1) - 1),
  ];
}

/** One pill of the filter bar's path. */
export interface BarPill {
  key: string;
  label: string;
  /** The words, for the tooltip. */
  title: string;
  /** A click: back to this point (`truncateTo`). */
  go: number;
  /** The ×: cut back to before the part (`truncateTo`), or remove one step (or one part of it). */
  cut: { truncate: number } | { remove: number; part: ChipPart | null };
  /** A node's levels: each part of its name goes to its level (`steps`); the last is the node itself. */
  levels?: { label: string; title: string; steps: Step[] }[];
}

/**
 * The filter bar's pills (docs/specs/MODERN-UI.md "Spots" › "The path"): a map node's steps as one
 * pill, each street's line one, any other step as before (`stepChips`: an Actions-tab line has a pill
 * per part). `label` names a step pill (the bar's own pill text).
 */
export function barPills(steps: readonly Step[], label: (s: Step) => string = stepLabel): BarPill[] {
  return pathParts(steps).flatMap((p): BarPill[] => {
    if (p.kind !== 'step') {
      const levels = p.levels && named(p.levels)
        .map((l) => ({ label: l.short, title: l.long, steps: l.steps }));
      return [{ key: `${p.first}:${p.kind}`, label: p.label, title: p.title, go: p.last, cut: { truncate: partCut(p) }, levels }];
    }
    return stepChips(p.step, label).map((chip) => ({
      key: `${p.first}:${chip.part ?? ''}`, label: chip.label, title: chip.label, go: p.first, cut: { remove: p.first, part: chip.part },
    }));
  });
}

/**
 * The filter bar's pill of a spot handed over from the Spots tab (lib/modern/filter.ts
 * `ModernFilter.spot`, "Use in other tabs"): one pill for the whole path, "Spot: SRP · Raiser · IP ·
 * BTN vs BB › Flop x·B", its parts' words in the tooltip. Its × removes it whole.
 */
export function spotPillView(steps: readonly Step[]): { label: string; title: string } {
  const parts = pathParts(steps);
  return {
    label: t('Spot: {path}', { path: parts.map((p) => p.label).join(' › ') }),
    title: parts.map((p) => p.title).join(' › '),
  };
}
