/**
 * Body of a date popover (Statistics header, Sessions list): the shared panel plus Hand2Note's
 * buttons: a preset only selects, Apply applies, Reset (back to
 * All Time) shows while the choice is not All Time.
 */
import { useState } from 'react';
import DatePeriodPanel from '@/components/date-filter/DatePeriodPanel';
import { Button } from '@/components/ui/button';
import type { DatePeriod } from '@/lib/reports/steps';
import { t } from '@/lib/i18n';

export default function DatePeriodPopoverBody({ initial, allowLastSession, onApply }: {
  initial: DatePeriod;
  allowLastSession?: boolean;
  onApply: (period: DatePeriod) => void;
}) {
  const [draft, setDraft] = useState<DatePeriod>(initial);
  return (
    <>
      <DatePeriodPanel value={draft} allowLastSession={allowLastSession} onChange={setDraft} />
      <div className="flex items-center justify-end gap-2">
        {draft.kind !== 'all' && (
          <Button variant="outline" size="sm" onClick={() => setDraft({ kind: 'all' })}>
            {t('Reset')}
          </Button>
        )}
        <Button size="sm" onClick={() => onApply(draft)}>
          {t('Apply')}
        </Button>
      </div>
    </>
  );
}
