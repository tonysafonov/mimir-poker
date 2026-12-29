/**
 * Spot Review: one screen for the spot in the global filter (spot/SpotReview), or a short pick list
 * when the filter holds none (spot/SpotPicker). Off the rail: Focus opens it, and the link back
 * returns the situation Focus read, since Focus can't read a spot step, and the checklist's stack
 * switch, which its router state carries.
 */
import type { MouseEvent } from 'react';
import { t } from '@/lib/i18n';
import { ChevronLeft } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import type { FocusReturn } from '@/lib/focus/rank';
import { FOCUS_PATH } from '@/lib/screens';
import { useHandOff, useModernFilter } from '../filter/FilterContext';
import { hasSpot } from './spot/model';
import StudyLink from './StudyLink';
import SpotPicker from './spot/SpotPicker';
import SpotReview from './spot/SpotReview';

export default function SpotReviewScreen() {
  const { filter, openSpot } = useModernFilter();
  const opened = useLocation().state as FocusReturn | null;
  const spot = hasSpot(filter.steps);
  const handOff = useHandOff();
  const back = (click: MouseEvent<HTMLAnchorElement>) => {
    if (!opened && !spot) return;
    // the link's own navigation takes the step (FilterContext useHandOff)
    handOff(click);
    openSpot({ steps: opened?.focus_steps ?? [] });
  };
  return (
    <div className="flex flex-col gap-1">
      <Link
        to={FOCUS_PATH}
        state={opened}
        onClick={back}
        className="inline-flex w-fit items-center gap-0.5 rounded-control text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="size-3.5" aria-hidden />
        {t('Focus')}
      </Link>
      <div><StudyLink steps={spot ? filter.steps : undefined} /></div>
      {spot ? <SpotReview /> : <SpotPicker />}
    </div>
  );
}
