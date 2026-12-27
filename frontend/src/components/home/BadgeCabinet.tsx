/**
 * The badge shelf: the earned badges, best metal first; the locked ones folded into one line
 * ("9 locked") that opens them, so the set can still be seen whole. The whole career's shelf, both
 * session types (`readBadges`); a category with no badge has no tab.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  Award, Bomb, ChevronDown, Boxes, Bug, Calendar, CalendarClock, Coins, Crown, Eye, Factory, Flag, Flame, Footprints, Gem, Hammer, HandCoins, Hourglass,
  Landmark, Mountain, MousePointerClick, NotebookPen, Rocket, Shell, Snowflake, Sparkles, Spade, Swords, Target, Telescope, ThumbsDown, Ticket, Trophy, Waves, Zap, type LucideProps,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader } from '@/components/ui/panel';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { BADGE_CATEGORIES, badgeLines, shelfOrder, type Badge, type BadgeCategory } from '@/lib/home/badges';
import { cn } from '@/lib/utils';
import './player-card.css';
import { st, t } from '@/lib/i18n';

export const BADGE_ICONS: Record<string, ComponentType<LucideProps>> = {
  hands: Boxes, sessions: Calendar, hours: Hourglass, rooms: Footprints, stake: Mountain, big_day: Factory,
  notes: NotebookPen, marked: Eye, spots: Target, checkpoints: Flag,
  winning_sessions: Coins, best_session: Rocket, big_pot: HandCoins, positive_ev: Landmark,
  tournaments: Ticket, cashes: Award, final_tables: Telescope, wins: Trophy,
  three_bets: Swords, steals: MousePointerClick, squeezes: Shell, five_bets: Snowflake, river_raise: Waves, showdown_wins: Spade,
  quads: Sparkles, straight_flush: Zap, royal: Crown, suckout: Flame, bad_beat: ThumbsDown, running_hot: Gem, aces_cracked: Bomb,
  aces: CalendarClock, hammer: Hammer, aces_folded: Bug,
};

export function Medal({ badge, isNew = false, size }: { badge: Badge; isNew?: boolean; size?: 'xs' }) {
  const Icon = BADGE_ICONS[badge.def.id] ?? Award;
  return (
    <span className={cn('medal', size === 'xs' && 'medal-xs')} data-metal={badge.metal ?? 'none'} data-new={isNew ? '' : undefined}>
      <span className="medal-inner"><Icon className={size === 'xs' ? 'size-4' : 'size-6'} aria-hidden /></span>
    </span>
  );
}

function Slot({ badge, isNew }: { badge: Badge; isNew: boolean }) {
  const lines = badgeLines(badge);
  const levels = badge.def.tiers.length;
  const status = badge.earned === 0 ? t('locked') : levels === 1 ? t('earned') : st(`${badge.metal}`);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="medal-slot flex flex-col items-center gap-1 rounded-control p-1.5 outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${st(badge.def.name)}, ${status}. ${lines.have}.${lines.goal ? ` ${lines.goal}.` : ''}`}
        >
          <Medal badge={badge} isNew={isNew} />
          <span className={cn('w-full truncate text-center text-xs', badge.earned > 0 ? 'text-foreground' : 'text-subtle-foreground')}>{st(badge.def.name)}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-60">
        <p className="font-medium">{st(badge.def.name)}{isNew ? ` · ${t('New')}` : ''}</p>
        <p>{lines.have}</p>
        {lines.goal && <p className="opacity-80">{lines.goal}</p>}
        {badge.def.note && <p className="opacity-80">{st(badge.def.note)}</p>}
      </TooltipContent>
    </Tooltip>
  );
}

type Shelf = BadgeCategory | 'all';

export default function BadgeCabinet({ badges, fresh }: { badges: readonly Badge[]; fresh: ReadonlySet<string> }) {
  const [shelf, setShelf] = useState<Shelf>('all');
  const [showLocked, setShowLocked] = useState(false);
  // Only the categories the shelf has
  const categories = useMemo(() => BADGE_CATEGORIES.filter((c) => badges.some((b) => b.def.category === c.id)), [badges]);
  const ordered = useMemo(() => shelfOrder(shelf === 'all' ? badges : badges.filter((b) => b.def.category === shelf)), [badges, shelf]);
  const earnedShown = ordered.filter((b) => b.earned > 0);
  const lockedShown = ordered.filter((b) => b.earned === 0);
  const earned = badges.filter((b) => b.earned > 0).length;
  // A category tab is never taller or shorter than All: the page doesn't jump under the pointer
  const body = useRef<HTMLDivElement>(null);
  const [allHeight, setAllHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (shelf === 'all' && body.current) setAllHeight(body.current.offsetHeight);
  }, [shelf, showLocked, badges]);

  return (
    <Panel aria-label={t('Badges')}>
      <PanelHeader
        icon={<Award />}
        title={<>{t('Badges')} <span className="text-sm font-normal text-muted-foreground">{t('{earned} of {total}', { earned, total: badges.length })}</span></>}
        meta={fresh.size > 0 ? <span className="text-highlight">{t('{count} new since your last visit', { count: fresh.size })}</span> : undefined}
        actions={(
          <ToggleGroup type="single" value={shelf} onValueChange={(v) => v && setShelf(v as Shelf)} className="flex-wrap" aria-label={t('Badge category')}>
            <ToggleGroupItem value="all">{t('All')}</ToggleGroupItem>
            {categories.map((c) => <ToggleGroupItem key={c.id} value={c.id}>{st(c.label)}</ToggleGroupItem>)}
          </ToggleGroup>
        )}
      />
      <div ref={body} className="flex flex-col gap-1" style={shelf === 'all' ? undefined : { minHeight: allHeight }}>
        {earnedShown.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1">
            {earnedShown.map((b) => <Slot key={b.def.id} badge={b} isNew={fresh.has(b.def.id)} />)}
          </div>
        ) : <p className="px-2 py-2 text-sm text-muted-foreground">{t('None earned here yet.')}</p>}
        {lockedShown.length > 0 && (
          <>
            <Button variant="ghost" size="sm" className="self-start text-muted-foreground" aria-expanded={showLocked} onClick={() => setShowLocked((v) => !v)}>
              <ChevronDown className={cn('transition-transform', showLocked && 'rotate-180')} aria-hidden />
              {t('{count} locked', { count: lockedShown.length })}
            </Button>
            {showLocked && (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1">
                {lockedShown.map((b) => <Slot key={b.def.id} badge={b} isNew={false} />)}
              </div>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
