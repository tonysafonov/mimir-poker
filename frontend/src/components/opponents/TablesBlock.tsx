/**
 * Field tab, "How you do against them" (FIELD.md §10): how the target does by who was at the table
 * (lib/opponents/tables.ts). One row
 * each: hands with the sample word, share, EV bb/100 with its interval (the spot row's texts,
 * lib/spots/row.ts `spotRowView`), and the clean view it sets. Narrower than a spot row (no
 * contribution: the rows overlap), so it fits beside the field table. Props only.
 */
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toneClass } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { SPOT_ROW_CAPTIONS, spotRowView, type SpotFigureTone, type SpotRowData } from '@/lib/spots/row';
import { TABLE_ACTION_WORDS, tableHint, type TableClean, type TableKind } from '@/lib/opponents/tables';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const GRID = 'grid grid-cols-[minmax(0,1fr)_5.5rem_3.5rem_7rem_5.5rem] items-center gap-x-3 px-cell-x';
/** Below 42rem of block width (the right half of the Field part's two columns) the row name takes
 *  a line of its own above the numbers, so it doesn't wrap word by word in a narrow first column. */
const NARROW_NAME = '@max-2xl:col-span-full @max-2xl:pb-0.5';
const NARROW_FIRST_FIGURE = '@max-2xl:col-start-2';

export interface TablesBlockRow {
  kind: TableKind;
  /** Null while its tree loads. */
  data: SpotRowData | null;
  clean: TableClean;
}

function figureClass(tone: SpotFigureTone): string {
  if (tone === 'plain') return 'text-foreground';
  return tone === 'subtle' ? 'text-subtle-foreground' : toneClass(tone);
}

function Header() {
  const captions = [
    { label: t('Who was at the table'), hint: t("Hands of the filter by who else was dealt in. Fish and Reg are the Field's classes: your marks, your Fish and Reg rules, then the reg rule (Settings › Regular).") },
    SPOT_ROW_CAPTIONS.hands,
    SPOT_ROW_CAPTIONS.share,
    SPOT_ROW_CAPTIONS.ev,
  ];
  return (
    <TooltipProvider delayDuration={300}>
      <div className={cn(GRID, 'min-h-row-header border-b border-border py-1 text-label text-muted-foreground')}>
        {captions.map((c, i) => (
          <Tooltip key={c.label}>
            <TooltipTrigger type="button" className={cn('min-w-0 rounded-control text-label leading-tight outline-none focus-visible:ring-2 focus-visible:ring-ring', i === 0 ? 'text-left' : 'truncate text-right')}>
              {c.label}
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">{c.hint}</TooltipContent>
          </Tooltip>
        ))}
        <div />
      </div>
    </TooltipProvider>
  );
}

function Row({ data, clean, kind, minHands, onClean }: { data: SpotRowData; clean: TableClean; kind: TableKind; minHands: number | null; onClean: (c: TableClean) => void }) {
  const view = spotRowView(data);
  const words = TABLE_ACTION_WORDS[kind];
  return (
    <div className={cn(GRID, 'border-b border-border-subtle py-1 last:border-b-0', clean.active && 'bg-overlay-selected')}>
      <div className={cn('min-w-0 leading-tight', NARROW_NAME)} title={tableHint(kind, minHands)}>
        <div className="text-cell text-foreground">{data.name}</div>
        <div className="text-label text-muted-foreground">{data.plain}</div>
      </div>
      <div className={cn('min-w-0 text-right leading-tight', NARROW_FIRST_FIGURE)} title={`${view.hands_exact}. ${view.sample_hint}`}>
        <div className="truncate text-cell text-foreground">{view.hands}</div>
        <div className={cn('text-2xs', view.sample === 'thin' || view.sample === 'none' ? 'text-subtle-foreground' : 'text-muted-foreground')}>{view.sample_label}</div>
      </div>
      <div className="truncate text-right text-cell text-muted-foreground">{view.share}</div>
      <div className="min-w-0 text-right">
        <div className={cn('truncate text-cell', figureClass(view.ev.tone))}>{view.ev.text}</div>
        {view.ev.band !== null && <div className="truncate text-2xs text-muted-foreground">{view.ev.band}</div>}
      </div>
      <div className="flex justify-end">
        <Button
          variant={clean.active ? 'secondary' : 'outline'}
          size="sm"
          title={clean.active ? words.on : data.hands === 0 ? t('No hands here: the clean view would change nothing.') : undefined}
          aria-pressed={clean.active}
          disabled={!clean.active && data.hands === 0}
          onClick={() => onClean(clean)}
        >
          {clean.active ? words.clear : words.set}
        </Button>
      </div>
    </div>
  );
}

export function TablesBlock({ rows, onClean, footnote, minHands = null }: {
  rows: TablesBlockRow[];
  /** The reg rule's min_hands, for the fish row's tooltip; null while unknown. */
  minHands?: number | null;
  onClean: (clean: TableClean) => void;
  /** A line under the rows (hands with neither). */
  footnote?: string | null;
}) {
  useStatAppearanceVersion(); // hand counts follow the Shorten Amounts setting
  return (
    <div className="@container flex min-w-0 flex-col">
      <Header />
      {rows.map(({ kind, data, clean }) => (data
        ? <Row key={kind} kind={kind} data={data} clean={clean} minHands={minHands} onClean={onClean} />
        : <Skeleton key={kind} className="mx-cell-x my-1 h-row" aria-busy />))}
      {footnote && <p className="px-cell-x pt-2 pb-1 text-xs text-subtle-foreground">{footnote}</p>}
    </div>
  );
}
