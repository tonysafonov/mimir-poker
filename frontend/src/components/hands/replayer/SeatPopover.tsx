/**
 * A seat's popover in the replayer (docs/specs/FIELD.md §15.1): the player's name and room, his
 * cash numbers "as of now" with their intervals, his class Fish / Reg (MarkerPicker), a quick note
 * written from this hand (PlayerNotes in compact add mode, stored with the hand's id) and Open in
 * Names. Opened by clicking a seat plaque; the hero's seats have none. Model:
 * lib/players/seat-facts.ts.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import MarkerPicker from '@/components/opponents/MarkerPicker';
import PlayerNotes from '@/components/players/PlayerNotes';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import type { SeatFacts } from '@/lib/opponents/types';
import { nameCardQuery } from '@/lib/players/notes-api';
import { CASH_AS_OF_NOW_WORDS, NO_CASH_HANDS_WORDS, nameStatRows, seatNamesLink } from '@/lib/players/seat-facts';
import { roomName } from '@/lib/players/target';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export interface SeatPopoverProps {
  facts: SeatFacts;
  /** The hand is a tournament hand (the name card is read for tournaments; the numbers stay cash). */
  tournament: boolean;
  /** The hand the replayer shows: a quick note is stored with it. */
  handId: string;
  workspaceId: number;
  /** The seat plaque: a button, the popover's trigger. */
  children: ReactNode;
}

/** The name's room, from his card (the seat facts don't carry it); nothing while it loads or on an error. */
function RoomLine({ playerId, workspaceId, tournament }: { playerId: number; workspaceId: number; tournament: boolean }) {
  const card = useQuery(nameCardQuery({ workspace_id: workspaceId, player_id: playerId, session_type: tournament ? 'tournament' : 'cash' }));
  if (card.isPending) return <Skeleton className="h-4 w-24" />;
  if (!card.data?.site) return null;
  return <p className="truncate text-xs text-muted-foreground">{roomName(card.data.site)}</p>;
}

function StatsTable({ facts }: { facts: SeatFacts }) {
  if (!facts.stats) return <p className="text-xs text-muted-foreground">{NO_CASH_HANDS_WORDS}</p>;
  const rows = nameStatRows(facts.stats);
  return (
    <dl className="grid grid-cols-[auto_auto_1fr_auto] items-baseline gap-x-2 gap-y-0.5 text-xs">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="text-muted-foreground">{r.label}</dt>
          <dd className={cn('text-right font-semibold', r.thin ? 'text-subtle-foreground' : 'text-foreground')}>{r.value}</dd>
          <dd className="text-2xs text-subtle-foreground">{r.band ?? ''}</dd>
          <dd className="text-right text-2xs text-sample">{r.sample}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function SeatPopover({ facts, tournament, handId, workspaceId, children }: SeatPopoverProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        collisionPadding={8}
        className="flex max-h-(--radix-popover-content-available-height) w-80 flex-col gap-2 overflow-y-auto"
        aria-label={t('{name}: class, numbers and notes', { name: facts.username })}
        // Keys typed here are the popover's: they must not reach the hand drawer's document
        // shortcuts (Escape closes the drawer, j / k / arrows change the hand, m opens marks)
        onKeyDown={(e) => e.stopPropagation()}
        // Escape in the note editor cancels the editor only (its own handler), not the popover
        onEscapeKeyDown={(e) => { if (e.target instanceof HTMLTextAreaElement) e.preventDefault(); }}
      >
        <header className="min-w-0">
          <h3 className="truncate text-sm font-semibold" title={facts.username}>{facts.username}</h3>
          <RoomLine playerId={facts.player_id} workspaceId={workspaceId} tournament={tournament} />
        </header>

        <section className="flex flex-col gap-1" aria-label={CASH_AS_OF_NOW_WORDS}>
          <h4 className="text-label text-muted-foreground">{CASH_AS_OF_NOW_WORDS}</h4>
          <StatsTable facts={facts} />
        </section>

        <Separator />
        <section className="flex flex-col gap-1" aria-label={t('Player class')}>
          <h4 className="text-label text-muted-foreground">{t('Class')}</h4>
          <MarkerPicker
            playerId={facts.player_id}
            colorTag={facts.color_tag}
            marker={facts.marker}
            markerSource={facts.marker_source}
            compact
          />
        </section>

        <Separator />
        {/* PlayerNotes carries its own "Notes" heading and section */}
        <PlayerNotes playerId={facts.player_id} workspaceId={workspaceId} handId={handId} addMode compact />

        <Separator />
        <Button asChild variant="ghost" size="sm" className="self-start">
          <Link to={seatNamesLink(facts.player_id)} onClick={() => setOpen(false)}>
            {t('Open in Names')}
            <ArrowUpRight aria-hidden />
          </Link>
        </Button>
      </PopoverContent>
    </Popover>
  );
}
