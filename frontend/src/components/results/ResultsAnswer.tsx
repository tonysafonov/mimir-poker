/**
 * The answer on top of the Results tab: a few large figures, each with what it says under it and
 * why in a tooltip, then the sample in words. Cash: result, bb/100 with its range, the cards
 * (lib/results/answer.ts); tournaments: net won, ROI, ITM (lib/results/tournament.ts).
 */
import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { focusToneClass, type FocusTone } from '@/lib/tournaments/focus';
import { cn } from '@/lib/utils';

export interface AnswerFigureView {
  key: string;
  caption: string;
  text: string;
  tone: FocusTone;
  sub: string | null;
  hint: string;
}

/** A word with its reason in a tooltip (a sample word, a reading). */
export function HintWord({ word, hint, className }: { word: string; hint: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn('cursor-help whitespace-nowrap underline decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
        >
          {word}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{hint}</TooltipContent>
    </Tooltip>
  );
}

function Figure({ figure }: { figure: AnswerFigureView }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-label text-muted-foreground">{figure.caption}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className={cn('w-fit cursor-help text-2xl leading-tight font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring', focusToneClass(figure.tone))}>
            {figure.text}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-72">{figure.hint}</TooltipContent>
      </Tooltip>
      {figure.sub && <span className="truncate text-xs text-muted-foreground">{figure.sub}</span>}
    </div>
  );
}

export default function ResultsAnswer({ figures, sample, aside }: {
  figures: readonly AnswerFigureView[];
  /** The sample: "224,620 hands" and its word. */
  sample: { text: string; word: string; hint: string } | null;
  /** Right of the figures (the graph's gear). */
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-10 gap-y-3">
      {figures.map((f) => <Figure key={f.key} figure={f} />)}
      {sample && (
        <div className="flex min-w-0 flex-col">
          <span className="text-label text-muted-foreground">{sample.text}</span>
          <span className="text-sm text-foreground">
            <HintWord word={sample.word} hint={sample.hint} />
          </span>
        </div>
      )}
      {aside && <div className="ml-auto self-start">{aside}</div>}
    </div>
  );
}
