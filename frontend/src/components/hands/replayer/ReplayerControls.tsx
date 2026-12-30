import { t } from '@/lib/i18n';
import { cashSymbol, stakesCurrency } from '@/lib/format';
import { useEffect, useCallback, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Play, Pause, ChevronLeft, ChevronRight, SkipBack, SkipForward } from 'lucide-react';
import type { StreetKey } from './useReplayerState';

interface ReplayerControlsProps {
  currentStep: number;
  totalSteps: number;
  isPlaying: boolean;
  speed: number;
  streetLabel: string;
  streetStarts: { step: number; label: string; street: StreetKey }[];
  showBb: boolean;
  stakes?: string;
  onTogglePlay: () => void;
  onStepForward: () => void;
  onStepBack: () => void;
  onStreetForward: () => void;
  onStreetBack: () => void;
  onGoToStart: () => void;
  onGoToEnd: () => void;
  onGoToStep: (step: number) => void;
  onSetSpeed: (speed: number) => void;
  onSetShowBb: (showBb: boolean) => void;
  /** Speed buttons (off in quick replay, where any control stops the auto-play anyway). */
  showSpeed?: boolean;
  /** Focus the play button on mount (quick replay opened with the keyboard). */
  autoFocusPlay?: boolean;
  /** Space / arrows / Home / End / [ ] drive the replayer (default). Off for popovers that must not grab list keys. */
  keyboard?: boolean;
  /**
   * With `keyboard`: only keys pressed inside this element count (a popover keeps list keys out of the replayer).
   * Listens in the capture phase, because the popover stops the keys from bubbling to the document.
   */
  keyScope?: HTMLElement | null;
}

/** Controls that handle these keys themselves keep them: Space presses a button, arrows move a slider or a toggle group. */
const OWN_SPACE = 'button, [role="button"], [role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="slider"], a[href]';
const OWN_ARROWS = '[role="slider"], [role="radio"], [role="tab"], [role="menuitem"], [role="menu"] *, [role="listbox"] *';

function isEditable(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement);
}

/** Short street name under the progress bar: P / F / T / R, F2 for a second board's flop. */
function streetMark(s: { label: string; street: StreetKey }): string {
  const letter = s.street === 'preflop' ? 'P' : s.street.charAt(0).toUpperCase();
  const board = /\((\d)\)/.exec(s.label)?.[1];
  return board ? `${letter}${board}` : letter;
}

function ControlButton({ label, keys, children, ...props }: { label: string; keys: string; children: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} aria-keyshortcuts={keys} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">
        {label} <kbd className="ml-1 font-sans text-muted-foreground">{keys}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}

export default function ReplayerControls({
  currentStep,
  totalSteps,
  isPlaying,
  speed,
  streetLabel,
  streetStarts,
  showBb,
  stakes,
  onTogglePlay,
  onStepForward,
  onStepBack,
  onStreetForward,
  onStreetBack,
  onGoToStart,
  onGoToEnd,
  onGoToStep,
  onSetSpeed,
  onSetShowBb,
  showSpeed = true,
  autoFocusPlay = false,
  keyboard = true,
  keyScope,
}: ReplayerControlsProps) {
  const handleKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      if (keyScope && (!(e.target instanceof Node) || !keyScope.contains(e.target))) return;
      const target = e.target instanceof Element ? e.target : null;
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      switch (e.key) {
        case ' ':
          if (target?.closest(OWN_SPACE)) return;
          return run(onTogglePlay);
        case 'ArrowLeft':
          if (target?.closest(OWN_ARROWS)) return;
          return run(e.shiftKey ? onStreetBack : onStepBack);
        case 'ArrowRight':
          if (target?.closest(OWN_ARROWS)) return;
          return run(e.shiftKey ? onStreetForward : onStepForward);
        case '[':
          return run(onStreetBack);
        case ']':
          return run(onStreetForward);
        case 'Home':
          return run(onGoToStart);
        case 'End':
          return run(onGoToEnd);
      }
    },
    [onTogglePlay, onStepForward, onStepBack, onStreetForward, onStreetBack, onGoToStart, onGoToEnd, keyScope],
  );

  useEffect(() => {
    if (!keyboard) return;
    const capture = !!keyScope;
    document.addEventListener('keydown', handleKey, capture);
    return () => document.removeEventListener('keydown', handleKey, capture);
  }, [handleKey, keyboard, keyScope]);

  const marks = totalSteps > 0 ? streetStarts.filter((s) => s.street !== 'result') : [];

  return (
    <TooltipProvider delayDuration={400}>
      <div className="space-y-1.5">
        {/* Progress, with a mark at the start of every street */}
        <div className="px-1">
          <Slider
            min={0}
            max={Math.max(totalSteps, 1)}
            step={1}
            value={[currentStep]}
            onValueChange={([v]) => onGoToStep(v)}
            aria-label={t('Hand progress')}
            aria-valuetext={t('{street}, step {step} of {total}', { street: streetLabel, step: currentStep, total: totalSteps })}
            className="py-1.5"
          />
          <div className="relative h-4">
            {marks.map((m) => (
              <button
                key={m.step}
                type="button"
                tabIndex={-1}
                onClick={() => onGoToStep(m.step)}
                aria-label={t('Go to {label}', { label: m.label })}
                title={m.label}
                className={cn(
                  'absolute top-0 -translate-x-1/2 rounded-cell px-1 text-2xs leading-4 hover:bg-overlay-hover hover:text-foreground',
                  currentStep >= m.step ? 'text-muted-foreground' : 'text-subtle-foreground',
                )}
                // Radix keeps the 16px thumb inside the track: its centre runs from 8px to (width - 8px)
                style={{ left: `calc(8px + (100% - 16px) * ${m.step / totalSteps})` }}
              >
                {streetMark(m)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <ControlButton label={t('Start')} keys="Home" onClick={onGoToStart}>
            <SkipBack />
          </ControlButton>
          <ControlButton label={t('Step back')} keys={t('← (Shift+← street)')} onClick={onStepBack}>
            <ChevronLeft />
          </ControlButton>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={isPlaying ? 'secondary' : 'default'}
                size="icon-sm"
                className="w-10"
                aria-label={isPlaying ? t('Pause') : currentStep >= totalSteps ? t('Replay from the start') : t('Play')}
                aria-keyshortcuts="Space"
                data-replayer-play=""
                autoFocus={autoFocusPlay}
                onClick={onTogglePlay}
              >
                {isPlaying ? <Pause /> : <Play />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {isPlaying ? t('Pause') : t('Play')} <kbd className="ml-1 font-sans text-muted-foreground">Space</kbd>
            </TooltipContent>
          </Tooltip>
          <ControlButton label={t('Step forward')} keys={t('→ (Shift+→ street)')} onClick={onStepForward}>
            <ChevronRight />
          </ControlButton>
          <ControlButton label={t('End')} keys="End" onClick={onGoToEnd}>
            <SkipForward />
          </ControlButton>

          <span className="ml-1 truncate whitespace-nowrap text-xs text-muted-foreground">
            {streetLabel} <span className="text-subtle-foreground">{currentStep}/{totalSteps}</span>
          </span>

          <div className="flex-1" />

          {showSpeed && (
            <ToggleGroup type="single" size="sm" value={String(speed)} onValueChange={(v) => v && onSetSpeed(Number(v))} aria-label={t('Speed')}>
              {[1, 2, 3].map((s) => (
                <ToggleGroupItem key={s} value={String(s)} aria-label={t('{s}x speed', { s })} className="px-2 text-xs">
                  {s}x
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}

          <ToggleGroup type="single" size="sm" value={showBb ? 'bb' : 'usd'} onValueChange={(v) => v && onSetShowBb(v === 'bb')} aria-label={t('Amounts in')}>
            <ToggleGroupItem value="bb" aria-label={t('Big blinds')} className="px-2 text-xs">BB</ToggleGroupItem>
            <ToggleGroupItem value="usd" aria-label={stakesCurrency(stakes)} className="px-2 text-xs">{cashSymbol(stakesCurrency(stakes))}</ToggleGroupItem>
          </ToggleGroup>
        </div>
      </div>
    </TooltipProvider>
  );
}
