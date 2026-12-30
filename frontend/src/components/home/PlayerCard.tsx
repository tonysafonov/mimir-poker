/**
 * The player card: level, tier and play style, the name with room and stake, six stats in large
 * figures and the three best medals. Hands, badge count and money stay off the card on Home (the
 * career panel and the shelf show them); the shared image keeps them (lib/home/card-image.ts). It
 * is dealt face down and turned once per launch; after that the foil follows the pointer.
 */
import { useState } from 'react';
import mascotUrl from '@/assets/brand/mimir-mascot.webp';
import markUrl from '@/assets/brand/mimir-mark.svg';
import { grouped } from '@/lib/format';
import { badgeLines } from '@/lib/home/badges';
import type { PlayerCardModel } from '@/lib/home/card';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Medal } from './BadgeCabinet';
import { useCardTilt } from './useCardTilt';
import './player-card.css';
import { st, t } from '@/lib/i18n';

const DEALT_KEY = 'ohm.home.dealt';

/** The first showing of this launch; later visits don't replay the deal. */
function firstDeal(): boolean {
  try {
    if (sessionStorage.getItem(DEALT_KEY)) return false;
    sessionStorage.setItem(DEALT_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export default function PlayerCard({ card }: { card: PlayerCardModel }) {
  const { ref, onPointerMove, onPointerLeave } = useCardTilt<HTMLDivElement>();
  const [deal] = useState(firstDeal);
  const { level } = card;

  return (
    <div
      ref={ref}
      className="pc w-full"
      data-tier={level.tier}
      data-deal={deal ? '' : undefined}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerLeave}
      role="group"
      aria-label={t('Player card: {name}, level {level}, {tier}', { name: card.name, level: level.level, tier: st(level.tierName) })}
    >
      <div className="pc-body">
        <div className="pc-face pc-back" aria-hidden>
          <img src={markUrl} alt="" className="size-24" draggable={false} />
        </div>
        <div className="pc-face pc-front">
          <img src={mascotUrl} alt="" aria-hidden className="pc-art" draggable={false} />
          <div className="pc-foil" aria-hidden />
          <div className="pc-fade" aria-hidden />
          <div className="pc-glare" aria-hidden />
          <div className="pc-sweep" aria-hidden />
          <div className="pc-text">
            <div className="flex flex-col items-start">
              <span className="pc-level text-6xl leading-none font-semibold">{level.level}</span>
              <span className="pc-level mt-1 text-xs font-medium">{st(level.tierName)}</span>
              {card.style && <span className="mt-1 text-lg leading-tight font-bold tracking-wide text-foreground">{st(card.style)}</span>}
              <span className="pc-xp mt-1.5 h-1 w-16 overflow-hidden rounded-pill" title={`${grouped(level.xp)} XP`}>
                <span style={{ transform: `scaleX(${level.progress})` }} />
              </span>
            </div>

            <div className="mt-auto flex flex-col gap-2">
              <div className="min-w-0">
                <p className="truncate text-xl leading-tight font-semibold text-foreground">{card.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[card.style ? null : t('Style: too early to tell'), card.room, card.stake].filter(Boolean).join(' · ')}
                </p>
              </div>

              <dl className="pc-rule grid grid-cols-3 gap-x-2 gap-y-1.5 border-y py-2">
                {card.attributes.map((a) => (
                  <div key={a.label} className="flex flex-col-reverse items-center">
                    <dt className="text-label text-muted-foreground">{st(a.label)}</dt>
                    <dd className="text-xl leading-tight font-semibold text-foreground">{a.value}</dd>
                  </div>
                ))}
              </dl>

              {card.topBadges.length > 0 && (
                <div className="flex items-center justify-center gap-2" aria-label={t('Best badges')}>
                  {card.topBadges.map((b) => {
                    const lines = badgeLines(b);
                    return (
                      <Tooltip key={b.def.id}>
                        <TooltipTrigger asChild>
                          <span tabIndex={0} className="rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${st(b.def.name)}. ${lines.have}.`}>
                            <Medal badge={b} size="xs" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-60">
                          <p className="font-medium">{st(b.def.name)}</p>
                          <p>{lines.have}</p>
                          {lines.goal && <p className="opacity-80">{lines.goal}</p>}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
