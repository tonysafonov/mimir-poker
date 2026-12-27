/**
 * What the Field tab's frame hands each block (spec docs/specs/FIELD.md §2.5). The frame
 * (views/modern/opponents/OpponentsScreen.tsx) builds one `FieldBlockContext` per render and passes
 * it to every block of the Field part; blocks never read the global filter themselves, so each can
 * be built and tested apart. Types only.
 */
import type { PlayerTarget, SessionType } from '../players/types';
import type { ReportQuery, Step } from '../reports/types';
import type { CohortKey, FieldParams, FieldResponse } from './types';

/** Who the numbers are for (§1.1): the hero, another player, an alias or a multi-select. */
export type FieldTargetKind = 'hero' | 'player' | 'alias' | 'players';

/** The second field of a comparison (§12): its request and the words that name both sides. */
export interface FieldCompareSide {
  /** The B side's request. */
  params: FieldParams;
  /** "$0.10/$0.25", "PokerStars", "6-max", "Previous period": the B column's caption. */
  name: string;
  /**
   * The A side's caption when the picker narrowed it (the filter did not fix the compared kind, so
   * A became one value of it: "$0.05/$0.10"); null when A is the filter as it is.
   */
  aName: string | null;
}

/** Where a click-through opens (§2.6). */
export type OpenTarget = 'hands' | 'results';

export interface FieldBlockContext {
  /**
   * The A side: `matrixParams(ws, target, matrixChain)` with the session type (the Stats tab's
   * request), narrowed by the compare picker when it picked a pair (§12).
   */
  params: FieldParams;
  /** The B side when the Field's own comparison is on (§12); null otherwise. */
  compare: FieldCompareSide | null;
  /** The cohort switch's current key (§3.1). Always 'all' in tournaments. */
  cohort: CohortKey;
  sessionType: SessionType;
  targetKind: FieldTargetKind;
  /** The reported player's or alias's name when the target is not the hero (for "<name>'s bets"); null for the hero. */
  targetName: string | null;
  /** Room names of the target's hands under the filter (`FieldResponse.scope.rooms`), for the GG / muck wording. */
  rooms: string[];
  /**
   * Opens the target's hands in Hands / Results: keeps the filter's scope steps and matrix plain
   * steps, intersects `pos` / clips `date`, appends `steps` (`withCellSteps`, lib/opponents/open.ts)
   * and navigates. The frame implements it. Returns false (and does nothing) when the steps can't
   * meet the filter (an empty `pos` intersection, a date outside the filter).
   */
  openSteps: (steps: Step[], to: OpenTarget) => boolean;
  /** Whether `openSteps(steps, …)` would open anything (for disabling a link without trying it). */
  canOpen: (steps: Step[]) => boolean;
}

/**
 * Block components and their props (FIELD.md §2.5). Each lives in components/opponents/, is a
 * default export, and is rendered by the frame only (inside `LazyBlock`, which mounts it when it
 * scrolls near the viewport):
 *   CompositionBlock({ ctx, field })   §5     field: the frame's FieldResponse (the "now" numbers)
 *   ResponseGrid({ ctx })              §7
 *   AggressionBlock({ ctx })           §8
 *   ShowdownMix({ ctx })               §9
 *   AuditCards({ ctx })                §11
 *   ShoveBlock({ ctx })                §13    tournaments only
 *   NamesPart(props: NamesPartProps)   §14    the Names part
 */
export interface FieldBlockProps {
  ctx: FieldBlockContext;
}

/** The Names part (§14), rendered by the frame when `view=names`. */
export interface NamesPartProps {
  /** The whole filter as a Reports query (the players split's request; spot steps included). */
  query: ReportQuery;
  sessionType: SessionType;
  /** The Stats tab's request for the same target (unnarrowed). */
  fieldParams: FieldParams;
  /** The frame's field response (`type_rule.min_hands`, `scope.rooms`); undefined while loading. */
  field: FieldResponse | undefined;
  /** The open panel's player (URL `player`), null = closed. */
  playerId: number | null;
  onPlayer: (id: number | null) => void;
  /** URL `note=add`: open the panel's note editor in add mode once, then call `onNoteAddDone`. */
  noteAdd: boolean;
  onNoteAddDone: () => void;
  /** Push a plain step into the global filter (Filter to hands with this player). */
  onFilter: (step: Step) => void;
  /** Set the filter's date scope (the not-readable state's Last session / Today / This week buttons, §14.1). */
  onDateScope: (step: Step) => void;
  /** Clear the filter (the no-hands state's Clear filters, §2.7). */
  onClearFilters: () => void;
  /** Make the name the rail's player (Report on this player). */
  onReport: (target: PlayerTarget) => void;
  /** Make the name the rail's player and open the Stats tab (Open player stats, §14.8). */
  onHisNumbers: (target: PlayerTarget) => void;
}
