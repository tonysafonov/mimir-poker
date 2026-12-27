/**
 * The reported player at the top of the rail, under the mark (redesign trial A): who every screen
 * is about, Home included; the mark breathes while the app works. A click opens the player's menu:
 * pick another player or alias, go back to the hero, notes, alias actions. Someone other than the
 * active hero is marked, so reading an opponent is never mistaken for one's own game. Open Notes /
 * Add Note go to the player's panel in the Field tab's Names part (docs/specs/FIELD.md §14.4); the
 * marker dot and "has notes" come from his name card (usePlayerMarker).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronsUpDown, StickyNote, Undo2, UserRound, Users } from 'lucide-react';
import { MimirMark, useAppBusy } from '@/components/brand/MimirMark';
import PlayerDialog from '@/components/reports/PlayerDialog';
import { useAliasActions } from '@/components/players/useAliasActions';
import { useAddNotePlayer, usePlayerMarker, usePlayerNotes } from '@/components/players/usePlayerMarker';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { useFreshTarget } from '@/hooks/useFreshTarget';
import { getHeroes } from '@/lib/api';
import { addNoteLink, namesLink } from '@/lib/players/notes';
import { classDot } from '@/lib/players/class-colors';
import { roomDetail, targetCaption } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { useModernFilter } from '../filter/FilterContext';
import { markerName } from '@/lib/config/marker-name';
import { queryKeys } from '@/lib/query-keys';

export default function RailPlayer() {
  const { filter, setPlayer, workspaceId, sessionType, setSessionType } = useModernFilter();
  const [dialogOpen, setDialogOpen] = useState(false);
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000 });
  const hero = heroes.data?.active ?? null;
  const shown = useFreshTarget(filter.player); // an alias's current name / player count
  const caption = shown ? targetCaption(shown) : null;
  const name = caption ? caption.name : hero?.username;
  // roomDetail / targetCaption give ", GG Network": the rail shows it on its own line
  const detail = (caption ? caption.detail : roomDetail(hero?.site_name))?.replace(/^,\s*/, '');
  const notHero = filter.player !== null;
  const pick = (p: PlayerTarget, type?: SessionType) => {
    setDialogOpen(false);
    const isHero = p.kind === 'player' && !!hero && hero.username === p.username && (hero.site === p.site || hero.site_name === p.site);
    setPlayer(isHero ? null : p);
    if (type !== undefined && type !== sessionType) setSessionType(type);
  };
  const aliasActions = useAliasActions(workspaceId, filter.player);
  const marker = usePlayerMarker(workspaceId, filter.player);
  const notes = usePlayerNotes(workspaceId, filter.player);
  const addNotePlayer = useAddNotePlayer(workspaceId, filter.player);
  const navigate = useNavigate();
  const busy = useAppBusy();
  const Avatar = filter.player?.kind === 'alias' ? Users : UserRound;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              tooltip={name ? `${name}${detail ? ` · ${detail}` : ''}` : t('Player')}
              aria-label={t('Player')}
              className={cn('data-[state=open]:bg-sidebar-accent', notHero && 'ring-1 ring-primary/50')}
            >
              <span className="relative flex size-8 shrink-0 items-center justify-center">
                <MimirMark className="size-7" busy={busy} />
                {notHero && (
                  <span aria-hidden className="absolute -top-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-pill bg-background text-primary">
                    <Avatar className="size-3" />
                  </span>
                )}
                {marker && (
                  <span aria-hidden title={markerName(marker)} className={cn('absolute -right-0.5 -bottom-0.5 size-2.5 rounded-pill ring-2 ring-background', classDot(marker))} />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-sm font-medium text-foreground">
                  {name ?? (heroes.isPending ? t('Loading…') : t('Select player'))}
                </span>
                <span className="truncate text-xs text-muted-foreground">{notHero ? t('Not you · {room}', { room: detail ?? '' }) : detail}</span>
              </span>
              <ChevronsUpDown className="size-3.5! text-subtle-foreground" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="start" className="w-60">
            <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
              <UserRound aria-hidden />
              {t('Change player…')}
            </DropdownMenuItem>
            {notHero && hero && (
              <DropdownMenuItem onSelect={() => setPlayer(null)}>
                <Undo2 aria-hidden />
                {t('Back to {name}', { name: hero.username })}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {notes && (
              <DropdownMenuItem onSelect={() => navigate(namesLink(notes.playerId))}>
                <StickyNote aria-hidden />
                {t('Open Notes')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={addNotePlayer == null} onSelect={() => addNotePlayer != null && navigate(addNoteLink(addNotePlayer))}>
              {t('Add Note')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {aliasActions.items}
          </DropdownMenuContent>
        </DropdownMenu>
        {aliasActions.dialogs}
        <PlayerDialog open={dialogOpen} onOpenChange={setDialogOpen} onSelect={pick} sessionType={sessionType} allowMultiple />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
