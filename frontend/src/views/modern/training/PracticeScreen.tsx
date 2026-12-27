// Frozen until a reference to check answers against exists.
/** Training › Practice: the spot in progress, then decide first on the player's own hands of it. */
import { t } from '@/lib/i18n';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { savedSpotsQuery } from '@/lib/spots/api';
import { activeSpots } from '@/lib/spots/saved';
import { useModernFilter } from '../filter/FilterContext';
import DecideFirst from './practice/DecideFirst';
import SpotPicker, { type PickedSpot } from './spot/SpotPicker';
import WorkCard from './practice/WorkCard';

export default function PracticeScreen() {
  const { workspaceId, sessionType } = useModernFilter();
  const saved = useQuery(savedSpotsQuery(workspaceId));
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [picked, setPicked] = useState<PickedSpot | null>(null);

  if (saved.isPending) return <div className="p-4"><Skeleton className="h-40 w-full" /></div>;
  if (saved.isError) return <div className="p-4 text-sm text-muted-foreground">{t('Could not load')}</div>;

  const active = activeSpots(saved.data);
  const spot = active.find((s) => s.id === pickedId) ?? active[0];
  if (!spot) {
    if (!picked) return <div className="p-4"><SpotPicker actionLabel={t('Practice')} onPick={setPicked} /></div>;
    return (
      <div className="flex max-w-3xl flex-col gap-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-base text-foreground">{picked.name}</h1>
          <Button variant="outline" size="sm" onClick={() => setPicked(null)}>{t('Other spot')}</Button>
        </div>
        <DecideFirst key={picked.name} spot={{ steps: picked.steps, session_type: sessionType }} />
      </div>
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4 p-4">
      <WorkCard spot={spot} active={active} onPick={setPickedId} />
      <DecideFirst key={spot.id} spot={spot} />
    </div>
  );
}
