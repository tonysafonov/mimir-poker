import { Link } from 'react-router-dom';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PRACTICE_PATH } from '@/lib/screens';
import type { Step } from '@/lib/reports/types';
import type { SavedSpot } from '@/lib/spots/types';
import { suggestedAssignment } from '@/lib/training/exercise';
import type { Metric } from '@/lib/training/study';
import { t } from '@/lib/i18n';
import { useModernFilter } from '../filter/FilterContext';

const metrics: Record<string, Metric> = {
  'steal.vs_steal_fold.BB': 'bb_vs_steal.fold',
  'steal.vs_steal_call.BB': 'bb_vs_steal.call',
  'steal.vs_steal_3bet.BB': 'bb_vs_steal.reraise',
};
export default function StudyLink({ spot, cellId, steps, onOpen }: { steps?: Step[]; spot?: SavedSpot; cellId?: string; onOpen?: () => void }) {
  const { sessionType, workspaceId } = useModernFilter();
  if (sessionType !== 'cash' || (cellId && !metrics[cellId])) return null;
  if (spot && (spot.session_type !== 'cash' || !spot.steps.some(s =>
    (s.k === 'row' && /^P26[FCR]$/.test(s.key)) || (s.k === 'pos' && s.v.length === 1)))) return null;
  const context = spot?.steps ?? steps;
  const suggested = context && suggestedAssignment(context);
  const row = context?.find(s => s.k === 'row');
  const metric = cellId ? metrics[cellId] : row?.key === 'P26R' ? 'bb_vs_steal.reraise'
    : row?.key === 'P26C' ? 'bb_vs_steal.call' : row?.key === 'P26F' ? 'bb_vs_steal.fold' : undefined;
  const otherSpot = !suggested && !metric && context?.some(s => ['row', 'pot', 'next', 'faced', 'line'].includes(s.k));
  return (
    <Button asChild variant="outline" size="sm">
      <Link to={PRACTICE_PATH} state={{ fromStudyLink: true, workspaceId, steps: context, spotId: spot?.id, spotInstanceId: spot?.instance_id, metric }} onClick={onOpen}>
        <GraduationCap aria-hidden />{otherSpot ? t('Go to preflop practice') : suggested || spot || cellId ? t('Study this') : t('Study & practice')}
      </Link>
    </Button>
  );
}
