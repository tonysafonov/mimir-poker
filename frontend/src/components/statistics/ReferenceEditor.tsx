import { useState } from 'react';
import { Gauge, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { REFERENCE_DEMO } from '@/hooks/useReferenceValues';
import { statTitle } from '@/lib/general-titles';
import { GENERAL_CELLS } from '@/lib/h2n-layout';
import { t } from '@/lib/i18n';
import { findStats } from '@/lib/statistics/find';
import { DEFAULT_RANGES, parseReferenceForm, REFERENCE_IDS, type ReferenceRanges } from '@/lib/statistics/reference-values';

interface EditorProps {
  ranges: ReferenceRanges;
  onSave: (ranges: ReferenceRanges) => boolean;
}

// Keep filtered rows mounted so saving includes every edit and preserves hidden ranges.
function RangeForm({ ranges, onSave }: EditorProps) {
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState({ revision: 0, ranges });
  function replaceDraft(next: ReferenceRanges) {
    setDraft(prev => ({ revision: prev.revision + 1, ranges: next }));
    setQuery('');
    setInvalid('');
  }
  const [invalid, setInvalid] = useState('');
  const matches = query.trim() ? new Set(findStats(query, REFERENCE_IDS)) : null;
  const low = t('Lower bound');
  const high = t('Upper bound');

  return (
    <form
      className="flex min-h-0 flex-col gap-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const result = parseReferenceForm(new FormData(form));
        if ('invalid' in result) {
          setInvalid(result.invalid);
          setQuery('');
          const field = form.elements.namedItem(result.invalid + '.low');
          if (field instanceof HTMLInputElement) requestAnimationFrame(() => field.focus());
          return;
        }
        const isPreset = REFERENCE_IDS.every(id => (['low', 'high'] as const).every(
          side => result.ranges[id]?.[side] === DEFAULT_RANGES[id]?.[side],
        ));
        onSave(isPreset ? DEFAULT_RANGES : result.ranges);
      }}
    >
      <div className="flex items-center gap-2 pr-3">
        <Input
          type="search"
          aria-label={t('Find a stat')}
          placeholder={t('Find a stat')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
        />
        <span className="w-24 shrink-0 text-center text-xs text-muted-foreground">{low}</span>
        <span className="w-24 shrink-0 text-center text-xs text-muted-foreground">{high}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-2" key={draft.revision}>
        {matches?.size === 0 && <p className="py-2 text-sm text-muted-foreground">{t('No stat with that name')}</p>}
        {REFERENCE_IDS.map((id) => {
          const meta = GENERAL_CELLS[id];
          const title = statTitle(meta);
          return (
            <div key={id} hidden={!!matches && !matches.has(id)}>
              <div className="flex items-center gap-2 border-b border-border-subtle px-1 py-1.5">
                <span className="min-w-0 flex-1 text-xs">{title}{meta.stat !== 'af' && ' (%)'}</span>
                {(['low', 'high'] as const).map((side) => (
                  <Input
                    key={side}
                    className="h-control-sm w-24 text-right tabular-nums"
                    inputMode="decimal"
                    name={id + '.' + side}
                    defaultValue={draft.ranges[id]?.[side] ?? ''}
                    aria-label={title + ' · ' + (side === 'low' ? low : high)}
                    aria-invalid={invalid === id}
                    onChange={() => { if (invalid === id) setInvalid(''); }}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {invalid && (
        <p role="alert" className="text-sm text-destructive">
          {statTitle(GENERAL_CELLS[invalid])} · {t('Enter both bounds in increasing order or clear both fields.')}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => replaceDraft(DEFAULT_RANGES)}>
          {t('Restore defaults')}
        </Button>
        <Button type="button" variant="ghost" className="mr-auto" onClick={() => replaceDraft({})}>
          {t('Clear ranges')}
        </Button>
        <DialogClose asChild><Button type="button" variant="outline">{t('Cancel')}</Button></DialogClose>
        <Button type="submit">{t('Save')}</Button>
      </DialogFooter>
    </form>
  );
}

export function ReferenceEditor({ ranges, onSave }: EditorProps) {
  const [open, setOpen] = useState(false);
  const editing = Object.keys(ranges).length > 0;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {editing ? (
          <Button variant="ghost" size="icon-sm" aria-label={t('Edit reference values')} title={t('Edit reference values')}>
            <SlidersHorizontal aria-hidden />
          </Button>
        ) : (
          <Button variant="outline" size="sm">
            <Gauge aria-hidden />
            {t('Reference values')}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="h-[80vh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Your reference values')}</DialogTitle>
          <DialogDescription>
            {t('Mimir Poker defaults are estimates for 6-max cash games. Edit any range or clear both fields to skip it.')}
            {' '}{REFERENCE_DEMO
              ? t('Try ranges in this demo. Your changes disappear when you leave Stats.')
              : t('Save ranges on this device to compare your cash stats. Leave unused rows blank.')}
            {' '}{t('Use 0–100% with up to one decimal. AF is a ratio and can exceed 100.')}
          </DialogDescription>
        </DialogHeader>
        <RangeForm ranges={ranges} onSave={(next) => {
          const saved = onSave(next);
          if (saved) setOpen(false);
          return saved;
        }} />
      </DialogContent>
    </Dialog>
  );
}
