/**
 * What tournament Focus opens with: bb/100 and EV bb/100 by stack and position, then the stage read
 * from the stack, always with its note. A cell or a stage narrows the global filter.
 */
import { useMemo } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { positionClass } from '@/lib/general-notation';
import type { Step } from '@/lib/reports/types';
import {
  depthGrid,
  depthHeadline,
  focusToneClass,
  positionCaption,
  stageViews,
  type DepthFigure,
} from '@/lib/tournaments/focus';
import { STAGE_PROXY_NOTE, type DepthBlock, type TournamentFocusThresholds } from '@/lib/tournaments/types';
import { cn } from '@/lib/utils';
import FigureStrip from '@/components/focus/tournament/FigureStrip';
import ForcedAnteComparison from './ForcedAnteComparison';
import { FocusHint } from '@/components/focus/FocusHeader';
import { t } from '@/lib/i18n';

const OPENABLE = 'w-full rounded-control px-2 py-1 text-right outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring';

function Cell({ figure, onOpen, label }: { figure: DepthFigure | null; onOpen: (steps: Step[]) => void; label: string }) {
  if (figure === null) {
    return <TableCell className="px-2 text-right text-subtle-foreground">--</TableCell>;
  }
  const { filter } = figure;
  const body = (
    <>
      <div className={cn('text-cell', focusToneClass(figure.tone))}>{figure.bb100}</div>
      <div className="text-2xs text-muted-foreground">EV {figure.ev} · {figure.hands}</div>
    </>
  );
  return (
    <TableCell className="p-0" title={figure.hint}>
      {filter === null
        ? <div className="px-2 py-1 text-right">{body}</div>
        : <button type="button" aria-label={t('{label}: narrow the filter to it', { label })} className={OPENABLE} onClick={() => onOpen(filter)}>{body}</button>}
    </TableCell>
  );
}

export default function DepthSection({ depth, thresholds, onOpen }: {
  depth: DepthBlock;
  thresholds: TournamentFocusThresholds;
  onOpen: (steps: Step[]) => void;
}) {
  const grid = useMemo(() => depthGrid(depth, thresholds), [depth, thresholds]);
  const headline = useMemo(() => depthHeadline(depth, thresholds), [depth, thresholds]);
  const stages = useMemo(() => stageViews(depth, thresholds), [depth, thresholds]);

  return (
    <section aria-label={t('bb/100 by stack and position')} className="flex flex-col gap-block rounded-card border border-border bg-card p-gutter">
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-foreground">{t('bb/100 by stack and position')}</h2>
        <FigureStrip figures={headline.figures} label={t('Win rate of these hands')} />
        <ForcedAnteComparison depth={depth} />
        {headline.notes.length > 0 && <FocusHint label={t('Notes')} lines={headline.notes} />}
      </div>
      <div className="flex flex-col gap-1">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-label text-muted-foreground">{t('Stack')}</TableHead>
              <TableHead className="text-right text-label text-muted-foreground">{t('All')}</TableHead>
              {grid.positions.map((p) => (
                <TableHead key={p} className={cn('text-right text-label', positionClass(p.replace('HU', '')))}>{positionCaption(p)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell className="text-cell text-foreground">{row.label}</TableCell>
                <Cell figure={row.whole} onOpen={onOpen} label={row.label} />
                {row.cells.map((cell, i) => (
                  <Cell key={grid.positions[i]} figure={cell} onOpen={onOpen} label={`${row.label}, ${positionCaption(grid.positions[i])}`} />
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-label text-muted-foreground">{t('Each cell: bb/100, then EV bb/100 and hands. Click one to narrow the filter.')}</p>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="text-label text-muted-foreground">{t('Stage')}</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {stages.map((s) => {
            const { filter } = s;
            const body = (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-cell text-foreground">{s.label}</span>
                  <span className={cn('text-cell', focusToneClass(s.tone))}>{s.bb100}</span>
                </div>
                <div className="flex items-baseline justify-between gap-2 text-2xs text-muted-foreground">
                  <span>{s.range}</span>
                  <span>EV {s.ev} · {s.hands}</span>
                </div>
              </>
            );
            const frame = 'w-full rounded-control border border-border-subtle px-2 py-1 text-left';
            return filter === null
              ? <div key={s.key} className={frame} title={s.hint}>{body}</div>
              : (
                <button
                  key={s.key}
                  type="button"
                  title={s.hint}
                  aria-label={t('{label} stage: narrow the filter to it', { label: s.label })}
                  onClick={() => onOpen(filter)}
                  className={cn(frame, 'outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring')}
                >
                  {body}
                </button>
              );
          })}
        </div>
        <FocusHint label={t('Stage')} lines={[STAGE_PROXY_NOTE]} />
      </div>
    </section>
  );
}
