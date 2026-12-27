/**
 * One hand being read, docked beside a list that picks hands: the shared hand plot (its Mark button
 * opens the one mark panel), and the replayer on demand. For screens with their own hand list (Review).
 */
import { useState } from 'react';
import HandDrawer from '@/components/hands/HandDrawer';
import HandPanel from '@/components/hands/HandPanel';
import type { HandSummary } from '@/lib/api';
import { cn } from '@/lib/utils';

export default function ReadPanel({ hand, onClose, onPrev, onNext, inColumn = false }: {
  hand: Pick<HandSummary, 'id' | 'player_id' | 'all_in_ev_bb'>;
  onClose: () => void;
  /** The replayer's previous / next hand: the neighbours in the host's list. */
  onPrev: () => void;
  onNext: () => void;
  /** In a host's column (Review's two columns) instead of docked: the column's width. */
  inColumn?: boolean;
}) {
  const [replaying, setReplaying] = useState(false);

  return (
    <div className={cn('flex min-h-0 w-125 shrink-0 flex-col', inColumn && 'w-full min-w-0')}>
      <HandPanel
        handId={hand.id}
        playerId={hand.player_id}
        evBb={hand.all_in_ev_bb}
        onClose={onClose}
        onReplay={() => setReplaying(true)}
        className={inColumn ? 'w-full min-w-0 rounded-card border border-border' : undefined}
      />
      {replaying && (
        <HandDrawer
          handId={hand.id}
          playerId={hand.player_id}
          evBb={hand.all_in_ev_bb}
          onClose={() => setReplaying(false)}
          onPrev={onPrev}
          onNext={onNext}
        />
      )}
    </div>
  );
}
