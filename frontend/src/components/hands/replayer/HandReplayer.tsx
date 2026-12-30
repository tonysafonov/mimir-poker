import { t } from '@/lib/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getHeroes, type HandDetail } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { HandResultLine } from '@/components/hands/HandTextParts';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { factsById, isTournamentHand, seatFactIds, seatFactsLabel } from '@/lib/players/seat-facts';
import { seatFactsQuery } from '@/lib/players/seat-facts-api';
import { useReplayerState } from './useReplayerState';
import PokerTable, { type TableSeatFacts } from './PokerTable';
import ReplayerControls from './ReplayerControls';
import ReplayerLog from './ReplayerLog';
import { eventCaption } from './replayText';
import { QUICK_REPLAY_STEP_MS } from '@/lib/hands/gestures';
import { queryKeys } from '@/lib/query-keys';

/**
 * Reads the hand's seat facts once per hand (FIELD.md §15.1) and hands them to `children`: null
 * while they load, after an error (nothing extra is drawn: the landing demo answers unrecorded
 * requests with one) and when nobody at the table has a fact. Mounted only when the hand has player
 * ids (`seatFactIds`): a shared hand from a link has none, so the shared-hand page (no backend, no
 * query client, no workspace) never gets here.
 */
function SeatFactsReader({ hand, children }: { hand: HandDetail; children: (facts: TableSeatFacts | null) => ReactNode }) {
  const { activeWorkspaceId: workspaceId } = useWorkspace();
  // The workspace's hero accounts (shared with the Names part and the rail): their seats ask nothing
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000 });
  const heroNames = useMemo(() => heroes.data?.accounts.map((a) => a.username) ?? [], [heroes.data]);
  const ids = useMemo(() => seatFactIds(hand.players, heroNames), [hand.players, heroNames]);
  // Wait for the hero list (or its failure) so a hand asks once, not once without and once with it
  const query = useQuery({ ...seatFactsQuery(workspaceId, ids), enabled: !heroes.isPending && ids.length > 0 });
  const tournament = isTournamentHand(hand.stakes);
  const facts = useMemo<TableSeatFacts | null>(() => {
    if (!query.data || query.data.players.length === 0) return null;
    return { byId: factsById(query.data), tournament, handId: hand.id, workspaceId };
  }, [query.data, tournament, hand.id, workspaceId]);
  return <>{children(facts)}</>;
}

/** The table with its seat facts when the hand can have them, else as before. */
function TableWithFacts({ hand, enabled, children }: { hand: HandDetail; enabled: boolean; children: (facts: TableSeatFacts | null) => ReactNode }) {
  if (!enabled || seatFactIds(hand.players).length === 0) return <>{children(null)}</>;
  return <SeatFactsReader hand={hand}>{children}</SeatFactsReader>;
}

export default function HandReplayer({
  hand,
  quick = false,
  onManualControl,
  keyboard,
  keyScope,
  evBb,
  seatFacts,
  partial,
  initialStep,
  decision,
}: {
  partial?: boolean;
  initialStep?: number;
  decision?: (state: ReturnType<typeof useReplayerState>) => ReactNode;
  hand: HandDetail;
  /** Quick-replay mode: starts playing, one step per QUICK_REPLAY_STEP_MS, no document-level keys, no action log; any control stops it. */
  quick?: boolean;
  onManualControl?: () => void;
  /** Quick mode only: turn the replayer keys on (the popover was opened with the keyboard), scoped to `keyScope`. */
  keyboard?: boolean;
  keyScope?: HTMLElement | null;
  /** The hero's all-in EV (bb), shown on the result line when it differs. */
  evBb?: number | null;
  /**
   * Read and draw the players' seat facts (marker, numbers, notes; FIELD.md §15.1). Default: on,
   * except in quick-replay mode (a hover preview that closes when the pointer leaves).
   */
  seatFacts?: boolean;
}) {
  const [showBb, setShowBb] = useState(true);
  const replayer = useReplayerState(hand, quick ? { autoPlay: true, stepMs: QUICK_REPLAY_STEP_MS } : { partial, initialStep });
  // Any manual control stops the auto-play first, then does its own thing
  const manual = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
    if (quick) {
      replayer.pause();
      onManualControl?.();
    }
    fn(...args);
  };

  const format = { showBb, bbAmount: hand.bb_amount, stakes: hand.stakes };
  const current = replayer.current;
  const isResult = current.street === 'result';
  const hero = hand.players.find((p) => p.is_hero);
  const caption = eventCaption(current.event, format);

  return (
    <div className="space-y-2" data-full-replayer={quick ? undefined : ''}>
      {(hand.rit_boards > 1 || hand.is_cashout) && (
        <div className="flex gap-2">
          {hand.rit_boards > 1 && (
            <Badge variant="outline" className="text-muted-foreground">
              {hand.rit_boards === 2 ? t('Run it twice') : t('Run it {n} times', { n: hand.rit_boards })}
            </Badge>
          )}
          {hand.is_cashout && (
            <Badge variant="outline" className="text-muted-foreground">
              {t('EV cashout')}
            </Badge>
          )}
        </div>
      )}

      <TableWithFacts hand={hand} enabled={seatFacts ?? !quick}>
        {(facts) => (
          <>
            {facts && <p className="px-1 text-2xs text-subtle-foreground">{seatFactsLabel(facts.tournament)}</p>}
            <PokerTable snapshot={current} format={format} seatFacts={facts} />
          </>
        )}
      </TableWithFacts>

      {/* What this step did; the result only once the hand is over (our own choice: Hand2Note's replayer hand list colours the hand by hero result during playback; we hide it until the last step) */}
      <div aria-live="polite" aria-atomic className="flex min-h-5 items-baseline gap-2 px-1 text-sm">
        {isResult ? (
          hero ? <HandResultLine wonBb={hero.won_bb} evBb={evBb} /> : <span className="text-muted-foreground">{t('Result')}</span>
        ) : (
          <>
            {current.event.kind !== 'street' && <span className="text-xs text-subtle-foreground">{current.streetLabel}</span>}
            <span className="text-foreground">{caption}</span>
          </>
        )}
      </div>

      {replayer.snapshots.length > 1 && <ReplayerControls
        currentStep={replayer.currentStep}
        totalSteps={replayer.snapshots.length - 1}
        isPlaying={replayer.isPlaying}
        speed={replayer.speed}
        streetLabel={current.streetLabel}
        streetStarts={replayer.streetStarts}
        showBb={showBb}
        stakes={hand.stakes}
        onTogglePlay={replayer.togglePlay}
        onStepForward={manual(replayer.stepForward)}
        onStepBack={manual(replayer.stepBack)}
        onStreetForward={manual(replayer.streetForward)}
        onStreetBack={manual(replayer.streetBack)}
        onGoToStart={manual(replayer.goToStart)}
        onGoToEnd={manual(replayer.goToEnd)}
        onGoToStep={manual(replayer.goToStep)}
        onSetSpeed={manual(replayer.setSpeed)}
        onSetShowBb={setShowBb}
        showSpeed={!quick}
        autoFocusPlay={quick && keyboard === true}
        keyboard={quick ? keyboard === true : true}
        keyScope={quick ? keyScope : undefined}
      />}

      {decision?.(replayer)}

      {!quick && (
        <ReplayerLog
          snapshots={replayer.snapshots}
          currentStep={replayer.currentStep}
          format={format}
          onGoToStep={manual(replayer.goToStep)}
        />
      )}
    </div>
  );
}
