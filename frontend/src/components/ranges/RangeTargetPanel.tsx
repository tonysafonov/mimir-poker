/**
 * The user's target ranges on the Ranges tab: pick or name one, draw it on the tab's grid (the
 * "Draw on the grid" switch), read the spot's hands against it (missing and extra starting hands as
 * counts), take the short list away. Rules: lib/ranges/target.ts; storage: use-range-targets.ts.
 * Props only: the screen reads the hands (the played hands of the decision grid, else the range).
 */
import { t } from '@/lib/i18n';
import { Copy, Download, PenLine, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  TARGET_NAME_MAX,
  activeTarget,
  addTarget,
  drawTarget,
  extraLine,
  listText,
  missingLine,
  pickTarget,
  removeTarget,
  renameTarget,
  restoreTarget,
  targetListFileName,
  targetListText,
  targetTitle,
  unclearLine,
  type RangeTargets,
  type TargetCell,
  type TargetComparison,
} from '@/lib/ranges/target';
import { cn } from '@/lib/utils';

function downloadText(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** One list of starting hands, cut short; its hands can narrow the filter. */
function TargetList({ title, cells, onShow }: {
  title: string;
  cells: readonly TargetCell[];
  onShow: (classes: string[]) => void;
}) {
  const withHands = cells.filter((c) => c.hands > 0).map((c) => c.cls);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <h3 className="text-xs text-muted-foreground">{title}</h3>
        {withHands.length > 0 && (
          <Button variant="ghost" size="xs" onClick={() => onShow(withHands)}>{t('Show these hands')}</Button>
        )}
      </div>
      <p className="text-sm text-foreground">{listText(cells.map((c) => c.cls))}</p>
    </div>
  );
}

/** What the corner marks of the grid mean. */
function TargetLegend() {
  return (
    <p className="text-xs text-muted-foreground">
      {t('Dashed outline: in the target.')}{' '}
      <span className="font-semibold text-highlight">−</span> {t('missing')},{' '}
      <span className="font-semibold text-foreground">+</span> {t('extra')},{' '}
      <span className="font-semibold text-foreground">?</span> {t('too few hands to tell')}.
    </p>
  );
}

export default function RangeTargetPanel({
  stored, setStored, comparison, readable, loading, decision, situation, drawing, onDrawingChange, onShow,
}: {
  stored: RangeTargets;
  setStored: (update: (s: RangeTargets) => RangeTargets) => void;
  /** The spot's hands against the shown target; null when there is nothing to compare. */
  comparison: TargetComparison | null;
  /** False: no spot in the filter, so the range counts every hand dealt. */
  readable: boolean;
  loading: boolean;
  /** The hands are the decision grid's played (not folded) hands. */
  decision: boolean;
  /** The filter in words, for the copied list. */
  situation: string;
  drawing: boolean;
  onDrawingChange: (on: boolean) => void;
  /** Narrow the filter to these classes. */
  onShow: (classes: string[]) => void;
}) {
  const target = activeTarget(stored);

  const remove = () => {
    if (!target) return;
    setStored((s) => removeTarget(s, target.id));
    onDrawingChange(false);
    toast(t('{name} deleted', { name: targetTitle(target) }), {
      action: { label: t('Undo'), onClick: () => setStored((s) => restoreTarget(s, target)) },
    });
  };
  const create = () => {
    setStored(addTarget);
    onDrawingChange(true);
  };

  const listOf = () => (target && comparison ? targetListText(targetTitle(target), situation, comparison) : '');
  const copyList = () => {
    navigator.clipboard.writeText(listOf()).then(
      () => toast.success(t('List copied')),
      () => toast.error(t('Could not copy the list')),
    );
  };
  const exportList = () => {
    if (target) downloadText(listOf(), targetListFileName(targetTitle(target)));
  };

  return (
    <section aria-labelledby="ranges-target-title" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-row flex-wrap items-center gap-2 px-1">
        <h2 id="ranges-target-title" className="text-label font-medium tracking-wide text-muted-foreground uppercase">{t('Against your target')}</h2>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={create}>
          <Plus aria-hidden />
          {t('New target')}
        </Button>
      </div>

      {!target ? (
        <p className="px-1 text-sm text-muted-foreground">
          {t('Draw the range you mean to play in a spot, then see which hands you skip and which you add. No ranges come with the app.')}
        </p>
      ) : (
        <div className="flex flex-col gap-block px-1">
          <div className="flex items-center gap-2">
            {stored.targets.length > 1 ? (
              <Select value={target.id} onValueChange={(id) => setStored((s) => pickTarget(s, id))}>
                <SelectTrigger size="sm" aria-label={t('Target shown')} className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {stored.targets.map((tg) => (
                    <SelectItem key={tg.id} value={tg.id}>{targetTitle(tg)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Input
              aria-label={t('Target name')}
              value={target.name}
              maxLength={TARGET_NAME_MAX}
              className={cn(stored.targets.length > 1 ? 'w-32' : 'flex-1')}
              onChange={(e) => setStored((s) => renameTarget(s, target.id, e.target.value))}
            />
            <Button variant="ghost" size="icon-sm" aria-label={t('Delete target')} onClick={remove}>
              <Trash2 aria-hidden />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-pressed={drawing}
              className={cn(drawing && 'bg-overlay-selected')}
              onClick={() => onDrawingChange(!drawing)}
            >
              <PenLine aria-hidden />
              {drawing ? t('Done drawing') : t('Draw on the grid')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={target.classes.length === 0}
              onClick={() => setStored((s) => drawTarget(s, target.id, []))}
            >
              {t('Clear')}
            </Button>
          </div>

          {drawing || target.classes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('Press and drag on the grid to draw the target. A press on a drawn hand erases.')}</p>
          ) : null}
          {target.classes.length === 0 ? null : !readable ? (
            <p className="text-sm text-muted-foreground">
              {t('Pick a spot first: with no spot in the filter the range counts every hand dealt, so nothing reads as missing or extra.')}
            </p>
          ) : loading ? (
            <Skeleton className="h-control w-full" aria-busy />
          ) : !comparison ? (
            <p className="text-sm text-muted-foreground">{t('No hands in this filter to compare.')}</p>
          ) : (
            <>
              <div className="flex flex-col gap-0.5 text-sm text-foreground">
                <span>{missingLine(comparison)}</span>
                <span>{extraLine(comparison)}</span>
                {comparison.unclear.length > 0 && <span className="text-muted-foreground">{unclearLine(comparison)}</span>}
              </div>
              <TargetLegend />
              {comparison.missing.length > 0 && (
                <TargetList title={t('Forgotten hands')} cells={comparison.missing} onShow={onShow} />
              )}
              {comparison.extra.length > 0 && (
                <TargetList title={t('Extra hands')} cells={comparison.extra} onShow={onShow} />
              )}
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={copyList}>
                  <Copy aria-hidden />
                  {t('Copy list')}
                </Button>
                <Button variant="outline" size="sm" onClick={exportList}>
                  <Download aria-hidden />
                  {t('Export list')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {decision
                  ? t('Read from the hands you played at this decision: a fold is not played.')
                  : t('Read from the hands of the filter, so end it on the action you are checking, such as a raise. A filter that keeps folded hands shows them as played.')}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
