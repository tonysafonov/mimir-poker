/**
 * Focus tab of the modern layout, the modern home: how the player plays against the field.
 * Cash and tournaments ask different questions of the same filter, so each format has its screen.
 */
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { SPOT_REVIEW_PATH } from '@/lib/screens';
import { useModernFilter } from '../filter/FilterContext';
import StudyLink from '../training/StudyLink';
import CashFocus from './cash/CashFocus';
import TournamentFocus from './tournament/TournamentFocus';

export default function FocusScreen() {
  const { sessionType, filter } = useModernFilter();
  if (sessionType === 'tournament') return <TournamentFocus />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <StudyLink />
        <Button asChild size="sm" variant="outline">
          <Link to={SPOT_REVIEW_PATH} state={{ focus_steps: filter.steps }}>{t('Spot Review')}</Link>
        </Button>
      </div>
      <CashFocus />
    </div>
  );
}
