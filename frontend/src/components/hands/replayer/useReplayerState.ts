import { t } from '@/lib/i18n';
import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import type { HandDetail, HandAction, BoardCards } from '@/lib/api';
import { handCategory, type HandCategory } from '@/lib/hands/hand-rank';

/**
 * Build per-slot extra board cards from BoardCards, inheriting shared cards from Board 1.
 * Returns an array of 5 cards (or fewer if board is shorter).
 */
function buildFullExtraBoard(board1Cards: string[], extraBoard: BoardCards): string[] {
  const flop = extraBoard.flop.length > 0 ? extraBoard.flop : board1Cards.slice(0, 3);
  const turn = extraBoard.turn.length > 0 ? extraBoard.turn : board1Cards.slice(3, 4);
  const river = extraBoard.river.length > 0 ? extraBoard.river : board1Cards.slice(4, 5);
  return [...flop, ...turn, ...river];
}

// ── Types ────────────────────────────────────────────────────────────

export type StreetKey = 'preflop' | 'flop' | 'turn' | 'river' | 'result';
export type ActionVerb = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export interface SeatAction {
  verb: ActionVerb;
  /** Call: the amount added. Bet: the bet. Raise: the "to" amount. In BB. */
  amount: number | null;
  allIn: boolean;
}

export interface PlayerSnapshot {
  /** Database player id (HandPlayerDetail.player_id); null when the hand has none (a shared hand from a link). */
  player_id: number | null;
  username: string;
  position: string;
  stack: number;       // current stack in BB (at Result: after collecting)
  card1: string | null;
  card2: string | null;
  isFolded: boolean;
  isAllIn: boolean;
  lastAction: SeatAction | null;   // this street's last action
  currentBet: number;  // current street bet in BB
  wonBb: number;       // net result in BB
  collectedBb: number; // gross collected in BB (0 during action steps, filled at Result)
  isHero: boolean;
  /** Best hand at the result, for players who showed down on a single full board. */
  handName: HandCategory | null;
}

/** What a step did, for the caption under the table and the action log. */
export type ReplayEvent =
  | { kind: 'start'; blinds: { position: string; isHero: boolean; amount: number }[] }
  | { kind: 'action'; position: string; isHero: boolean; action: SeatAction; street: StreetKey }
  | { kind: 'street'; street: StreetKey; label: string; cards: string[] }
  | { kind: 'result' };

export interface Snapshot {
  pot: number;          // total pot in BB, bets on the felt included
  players: PlayerSnapshot[];
  board: string[];      // revealed community cards (always Board 1)
  board2Cards?: Record<number, string>;  // slot index → Board 2 card for diverging slots (RIT)
  activePlayerIdx: number | null;
  streetLabel: string;  // "Preflop", "Flop", etc.
  street: StreetKey;
  actionIdx: number;    // index in the original actions array (-1 for initial/street-transition)
  isStreetTransition: boolean;
  event: ReplayEvent;
}

export interface ReplayerState {
  snapshots: Snapshot[];
  currentStep: number;
  isPlaying: boolean;
  speed: number;        // multiplier: 0.5, 1, 2, 3
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  stepForward: () => void;
  stepBack: () => void;
  /** Jump to the next / previous street start (or the result). */
  streetForward: () => void;
  streetBack: () => void;
  goToStart: () => void;
  goToEnd: () => void;
  goToStep: (step: number) => void;
  setSpeed: (speed: number) => void;
  current: Snapshot;
  /** Steps that start a street (Preflop = 0, each new board, the result), for markers and jumps. */
  streetStarts: { step: number; label: string; street: StreetKey }[];
}

// ── Helpers ──────────────────────────────────────────────────────────

const STREET_ORDER = ['preflop', 'flop', 'turn', 'river'] as const;
const STREET_LABELS: Record<string, () => string> = {
  preflop: () => t('Preflop'),
  flop: () => t('Flop'),
  turn: () => t('Turn'),
  river: () => t('River'),
};

function buildBoard(board: HandDetail['board'], street: string): string[] {
  const cards: string[] = [];
  if (STREET_ORDER.indexOf(street as typeof STREET_ORDER[number]) >= 1) {
    cards.push(...board.flop);
  }
  if (STREET_ORDER.indexOf(street as typeof STREET_ORDER[number]) >= 2) {
    cards.push(...board.turn);
  }
  if (STREET_ORDER.indexOf(street as typeof STREET_ORDER[number]) >= 3) {
    cards.push(...board.river);
  }
  return cards;
}

// ── Snapshot Builder ─────────────────────────────────────────────────

const ACTION_VERBS = new Set<string>(['fold', 'check', 'call', 'bet', 'raise']);

export function buildSnapshots(hand: HandDetail, partial = false): Snapshot[] {
  const snapshots: Snapshot[] = [];

  // Order players by seat number, then rotate so hero is at index 0 (bottom center).
  // This preserves correct relative positions around the table.
  const bySeat = [...hand.players].sort((a, b) => a.seat - b.seat);
  const heroIdx = bySeat.findIndex(p => p.is_hero);
  const orderedPlayers = heroIdx >= 0
    ? [...bySeat.slice(heroIdx), ...bySeat.slice(0, heroIdx)]
    : bySeat;

  const initialPlayers: PlayerSnapshot[] = orderedPlayers.map(p => ({
    player_id: p.player_id ?? null,
    username: p.username,
    position: p.position,
    stack: p.stack_bb,
    card1: p.is_hero ? p.card1 : null,
    card2: p.is_hero ? p.card2 : null,
    isFolded: false,
    isAllIn: false,
    lastAction: null,
    currentBet: 0,
    wonBb: p.won_bb,
    collectedBb: 0,
    isHero: p.is_hero,
    handName: null,
  }));

  // Build a username→index map for quick lookups
  const nameToIdx: Record<string, number> = {};
  orderedPlayers.forEach((p, i) => { nameToIdx[p.username] = i; });
  // Actions have player="Hero" for hero and the actual username for villains
  const actorIdx = (a: HandAction): number | undefined => {
    const name = a.is_hero ? orderedPlayers.find(p => p.is_hero)?.username : a.player;
    return name ? nameToIdx[name] : undefined;
  };

  // A GG cash drop is in the pot before the posts
  let pot = hand.cash_drop_bb ?? 0;
  let players = initialPlayers.map(p => ({ ...p }));
  const copyPlayers = () => players.map(p => ({ ...p, lastAction: p.lastAction && { ...p.lastAction } }));

  // Group actions by street
  const actionsByStreet: Record<string, HandAction[]> = {};
  for (const a of hand.actions) {
    if (!actionsByStreet[a.street]) actionsByStreet[a.street] = [];
    actionsByStreet[a.street].push(a);
  }

  // Blind / ante postings set up the initial state; they aren't steps of their own
  const blindTypes = new Set(['post_sb', 'post_bb', 'post_ante', 'straddle', 'post_straddle']);
  const preflopActions = actionsByStreet['preflop'] || [];
  const blindPostings = preflopActions.filter(a => blindTypes.has(a.action));
  actionsByStreet['preflop'] = preflopActions.filter(a => !blindTypes.has(a.action));

  const blinds: { position: string; isHero: boolean; amount: number }[] = [];
  for (const bp of blindPostings) {
    const bpIdx = actorIdx(bp);
    if (bpIdx === undefined) continue;
    const p = players[bpIdx];
    if (bp.action === 'straddle' || bp.action === 'post_straddle') {
      // A straddle is the player's total post (his small blind included): SB posts 0.5, straddles 2
      // then 4, and has 4 in front (Hand2Note's replayer, side-by-side 2026-11-02 E-2)
      const add = Math.max(0, (bp.amount_bb ?? 0) - p.currentBet);
      p.stack -= add;
      pot += add;
      p.currentBet += add;
      const own = blinds.find((b) => b.position === p.position && b.isHero === p.isHero);
      if (own) own.amount = p.currentBet;
      else blinds.push({ position: p.position, isHero: p.isHero, amount: p.currentBet });
      continue;
    }
    const amt = bp.amount_bb ?? 0;
    p.stack -= amt;
    pot += amt;
    // An ante goes straight into the pot; blinds stay in front of the player
    if (bp.action !== 'post_ante') {
      p.currentBet += amt;
      blinds.push({ position: p.position, isHero: p.isHero, amount: amt });
    }
  }

  // Uncalled bets go back to their players when the street's bets are gathered (the next street or
  // the result). Not checked against Hand2Note: its replayer shows the whole shove on the felt;
  // when the excess comes back is our choice.
  let pendingReturns: { idx: number; amount: number }[] = [];
  const settleReturns = () => {
    for (const r of pendingReturns) {
      players[r.idx].stack += r.amount;
      pot -= r.amount;
    }
    pendingReturns = [];
  };

  // Initial snapshot (before any action)
  snapshots.push({
    pot,
    players: copyPlayers(),
    board: [],
    activePlayerIdx: null,
    streetLabel: t('Preflop'),
    street: 'preflop',
    actionIdx: -1,
    isStreetTransition: false,
    event: { kind: 'start', blinds },
  });

  let actionCounter = 0;
  for (const street of STREET_ORDER) {
    const streetActions = actionsByStreet[street] || [];
    // Skip streets that weren't reached: no actions AND no new cards dealt for this street
    const streetHasCards = street === 'flop' ? hand.board.flop.length > 0
      : street === 'turn' ? hand.board.turn.length > 0
      : street === 'river' ? hand.board.river.length > 0
      : false;
    if (street !== 'preflop' && streetActions.length === 0 && !streetHasCards) {
      continue;
    }

    // Street transition snapshot (new board cards revealed)
    if (street !== 'preflop') {
      // Bets go into the pot; this street's actions start fresh
      settleReturns();
      players = players.map(p => ({ ...p, currentBet: 0, lastAction: null }));
      const board = buildBoard(hand.board, street);
      const label = STREET_LABELS[street]?.() || street;
      snapshots.push({
        pot,
        players: copyPlayers(),
        board,
        activePlayerIdx: null,
        streetLabel: label,
        street,
        actionIdx: -1,
        isStreetTransition: true,
        event: { kind: 'street', street, label, cards: hand.board[street] },
      });
    }

    // Process each action
    for (const action of streetActions) {
      const pIdx = actorIdx(action);
      let seatAction: SeatAction | null = null;

      if (pIdx !== undefined && action.action === 'uncalled') {
        pendingReturns.push({ idx: pIdx, amount: action.amount_bb ?? 0 });
      } else if (pIdx !== undefined && ACTION_VERBS.has(action.action)) {
        const p = players[pIdx];
        const prevBet = p.currentBet;
        const verb = action.action as ActionVerb;
        const amount = action.amount_bb ?? 0;

        switch (verb) {
          case 'fold':
            p.isFolded = true;
            break;
          case 'call':
            p.stack -= amount;
            p.currentBet = prevBet + amount;
            pot += amount;
            break;
          case 'bet':
            p.stack -= amount;
            p.currentBet = amount;
            pot += amount;
            break;
          case 'raise': {
            // amount_bb is the "to" amount for the raise
            const increment = amount - prevBet;
            p.stack -= increment;
            p.currentBet = amount;
            pot += increment;
            break;
          }
        }

        if (action.is_all_in) p.isAllIn = true;
        seatAction = {
          verb,
          amount: verb === 'fold' || verb === 'check' ? null : amount,
          allIn: action.is_all_in,
        };
        p.lastAction = seatAction;
      }

      // Anything that isn't a betting action (shows, unknown types) is not a step of its own
      if (pIdx === undefined || !seatAction) {
        actionCounter++;
        continue;
      }
      const actor = players[pIdx];
      snapshots.push({
        pot,
        players: copyPlayers(),
        board: buildBoard(hand.board, street),
        activePlayerIdx: pIdx,
        streetLabel: STREET_LABELS[street]?.() || street,
        street,
        actionIdx: actionCounter,
        isStreetTransition: false,
        event: { kind: 'action', position: actor.position, isHero: actor.isHero, action: seatAction, street },
      });

      actionCounter++;
    }
  }

  // A truncated training hand has no result. Never synthesize a showdown.
  if (partial) return snapshots;
  settleReturns();
  const finalBoard = buildBoard(hand.board, 'river');
  const resultBoard = finalBoard.length > 0 ? finalBoard : buildBoard(hand.board, 'flop');
  const hasExtraBoards = (hand.extra_boards?.length ?? 0) > 0;

  // RIT transition players — reveal cards, clear action/bet state
  const ritPlayers = players.map((p, i) => {
    const orig = orderedPlayers[i];
    return {
      ...p,
      card1: orig.card1,
      card2: orig.card2,
      lastAction: null,
      currentBet: 0,
    };
  });

  // Result players — reveal cards, credit what each player collected, name the showdown hands
  const showdownPlayers: PlayerSnapshot[] = players.map((p, i) => {
    const orig = orderedPlayers[i];
    const investedBb = orig.stack_bb - p.stack;
    const collectedBb = Math.max(0, p.wonBb + investedBb);
    const showsDown = !p.isFolded && !!orig.card1 && !!orig.card2;
    return {
      ...p,
      card1: orig.card1,
      card2: orig.card2,
      collectedBb,
      stack: p.stack + collectedBb,
      currentBet: 0,
      lastAction: null,
      handName: showsDown && !hasExtraBoards && resultBoard.length === 5
        ? handCategory([orig.card1, orig.card2, ...resultBoard])
        : null,
    };
  });

  // RIT transition snapshots — animate each extra board street-by-street
  // board always stays as Board 1; board2Cards accumulates Board 2 diverging slots
  let ritBoard2Cards: Record<number, string> | undefined;

  if (hasExtraBoards) {
    for (let ebIdx = 0; ebIdx < hand.extra_boards.length; ebIdx++) {
      const extraBoard = hand.extra_boards[ebIdx];
      const fullExtra = buildFullExtraBoard(resultBoard, extraBoard);
      const boardLabel = hand.extra_boards.length > 1 ? ` (${ebIdx + 2})` : ' (2)';

      // Find diverging slots grouped by street
      const diverging: { slotIdx: number; board2Card: string; street: StreetKey }[] = [];
      for (let s = 0; s < Math.min(resultBoard.length, fullExtra.length); s++) {
        if (fullExtra[s] !== resultBoard[s]) {
          const street: StreetKey = s < 3 ? 'flop' : s === 3 ? 'turn' : 'river';
          diverging.push({ slotIdx: s, board2Card: fullExtra[s], street });
        }
      }

      if (diverging.length === 0) continue;

      // Group by street, preserving order
      const streetGroups: { street: StreetKey; slots: { slotIdx: number; board2Card: string }[] }[] = [];
      for (const d of diverging) {
        const last = streetGroups[streetGroups.length - 1];
        if (last && last.street === d.street) {
          last.slots.push(d);
        } else {
          streetGroups.push({ street: d.street, slots: [d] });
        }
      }

      // Accumulate board2Cards progressively across streets
      const acc: Record<number, string> = ritBoard2Cards ? { ...ritBoard2Cards } : {};

      for (const group of streetGroups) {
        for (const slot of group.slots) {
          acc[slot.slotIdx] = slot.board2Card;
        }
        const label = `${STREET_LABELS[group.street]()}${boardLabel}`;

        snapshots.push({
          pot,
          players: ritPlayers.map(p => ({ ...p })),
          board: resultBoard,
          board2Cards: { ...acc },
          activePlayerIdx: null,
          streetLabel: label,
          street: group.street,
          actionIdx: -1,
          isStreetTransition: true,
          event: { kind: 'street', street: group.street, label, cards: group.slots.map(sl => sl.board2Card) },
        });
      }

      ritBoard2Cards = { ...acc };
    }
  }

  snapshots.push({
    pot,
    players: showdownPlayers.map(p => ({ ...p })),
    board: resultBoard,
    board2Cards: ritBoard2Cards,
    activePlayerIdx: null,
    streetLabel: t('Result'),
    street: 'result',
    actionIdx: -1,
    isStreetTransition: false,
    event: { kind: 'result' },
  });

  return snapshots;
}

/** Steps that start a street: the first snapshot, each street transition, and the result. */
export function streetStartsOf(snapshots: readonly Snapshot[]): { step: number; label: string; street: StreetKey }[] {
  const out: { step: number; label: string; street: StreetKey }[] = [];
  snapshots.forEach((s, step) => {
    if (step === 0 || s.isStreetTransition || s.street === 'result') out.push({ step, label: s.streetLabel, street: s.street });
  });
  return out;
}

// ── Hook ─────────────────────────────────────────────────────────────

export interface ReplayerOptions {
  initialStep?: number;
  partial?: boolean;
  /** Start playing as soon as the hand is shown (quick replay). */
  autoPlay?: boolean;
  /** Fixed delay between steps in ms at 1x (divided by the speed), without street pauses. */
  stepMs?: number;
}

export function useReplayerState(hand: HandDetail, options: ReplayerOptions = {}): ReplayerState {
  const { autoPlay = false, stepMs } = options;
  const { partial, initialStep = 0 } = options;
  const snapshots = useMemo(() => buildSnapshots(hand, partial), [hand, partial]);
  const firstStep = Math.min(Math.max(initialStep, 0), snapshots.length - 1);
  const [currentStep, setCurrentStep] = useState(firstStep);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [speed, setSpeed] = useState(1);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const maxStep = snapshots.length - 1;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stepForward = useCallback(() => {
    setCurrentStep(s => Math.min(s + 1, maxStep));
  }, [maxStep]);

  const stepBack = useCallback(() => {
    setCurrentStep(s => Math.max(s - 1, 0));
  }, []);

  const goToStart = useCallback(() => {
    setCurrentStep(0);
    setIsPlaying(false);
    clearTimer();
  }, [clearTimer]);

  const goToEnd = useCallback(() => {
    setCurrentStep(maxStep);
    setIsPlaying(false);
    clearTimer();
  }, [maxStep, clearTimer]);

  const goToStep = useCallback((step: number) => {
    setCurrentStep(Math.max(0, Math.min(step, maxStep)));
  }, [maxStep]);

  const pause = useCallback(() => {
    setIsPlaying(false);
    clearTimer();
  }, [clearTimer]);

  const play = useCallback(() => {
    setIsPlaying(true);
  }, []);

  // Play at the last step starts the hand again
  const togglePlay = useCallback(() => {
    if (!isPlaying && currentStep >= maxStep) setCurrentStep(0);
    setIsPlaying(p => !p);
  }, [isPlaying, currentStep, maxStep]);

  const streetStarts = useMemo(() => streetStartsOf(snapshots), [snapshots]);

  const streetForward = useCallback(() => {
    setCurrentStep(s => streetStarts.find(st => st.step > s)?.step ?? maxStep);
  }, [streetStarts, maxStep]);

  // Back: to the start of this street, or of the previous one when already there
  const streetBack = useCallback(() => {
    setCurrentStep(s => [...streetStarts].reverse().find(st => st.step < s)?.step ?? 0);
  }, [streetStarts]);

  // Auto-advance when playing — uses timeout callback (not direct setState in effect body)
  useEffect(() => {
    if (!isPlaying || currentStep >= maxStep) {
      return;
    }

    const nextSnapshot = snapshots[currentStep + 1];
    const baseDelay = 800 / speed;
    const delay = stepMs !== undefined ? stepMs / speed : nextSnapshot?.isStreetTransition ? baseDelay * 1.5 : baseDelay;

    timerRef.current = setTimeout(() => {
      setCurrentStep(s => {
        const next = s + 1;
        if (next >= maxStep) {
          setIsPlaying(false);
        }
        return Math.min(next, maxStep);
      });
    }, delay);

    return () => clearTimer();
  }, [isPlaying, currentStep, maxStep, speed, stepMs, snapshots, clearTimer]);

  // Reset when hand changes
  const handId = hand.id;
  useEffect(() => {
    setCurrentStep(firstStep); // eslint-disable-line react-hooks/set-state-in-effect -- legitimate reset on prop change
    setIsPlaying(autoPlay);
    clearTimer();
  }, [handId, autoPlay, clearTimer, firstStep]);

  return {
    snapshots,
    currentStep,
    isPlaying,
    speed,
    play,
    pause,
    togglePlay,
    stepForward,
    stepBack,
    streetForward,
    streetBack,
    goToStart,
    goToEnd,
    goToStep,
    setSpeed,
    current: snapshots[currentStep] || snapshots[0],
    streetStarts,
  };
}
