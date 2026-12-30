import { t } from '@/lib/i18n';
import { useState, useEffect, useMemo, startTransition } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { HandDetail } from '@/lib/api';
import { handDetailQuery } from '@/components/hands/handDetailQuery';
import { HandPlayersTable, HandResultLine } from './HandTextParts';
import HandActionsDisplay from './HandActions';
import HandReplayer from './replayer/HandReplayer';
import TagChip from '@/components/marked/TagChip';
import MarkButton from '@/components/marked/MarkButton';
import { formatStakes, isChipStakes } from '@/lib/utils';
import { formatDateTime } from '@/lib/format';
import { plotPlayers, rowPlayer } from '@/lib/hands/hand-plot';
import { getShareUrl, anonymizeHand } from '@/lib/hand-codec';
import { RitBadge, CashoutBadge } from '@/components/hands/HandTypeBadge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import HandNote from './HandNote';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Share2, EyeOff, Eye } from 'lucide-react';
import { toast } from 'sonner';
export type HandViewMode = 'visual' | 'text' | 'raw';
type ViewMode = HandViewMode;

/** Local display preferences never opt a player into sharing names. */
function ShareHand({ hand }: { hand: HandDetail | null }) {
  const [open, setOpen] = useState(false);
  const [includeNames, setIncludeNames] = useState(false);

  const copyLink = async () => {
    if (!hand) return;
    try {
      await navigator.clipboard.writeText(getShareUrl(hand, { includeNames }));
      setOpen(false);
      toast.success(t('Link copied'));
    } catch {
      toast.error(t('Could not copy the link.'));
    }
  };

  return (
    <Popover open={open} onOpenChange={(next) => { setIncludeNames(false); setOpen(next); }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8 w-8 p-0" disabled={!hand}
          title={t('Share hand')} aria-label={t('Share hand')}>
          <Share2 className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t('Share hand')} className="flex w-80 flex-col gap-3 text-sm">
        <PopoverHeader>
          <PopoverTitle>{t('Share hand')}</PopoverTitle>
          <p>{t('Anyone with the link can see the cards, bets and results. Do not share GGPoker hands.')}</p>
          <p className="text-xs text-muted-foreground">
            {t('Copying is local. The link contains the hand after #. The browser loads mimirpoker.com and reads the hand locally. Any app you paste the link into can read it too.')}
          </p>
        </PopoverHeader>
        <label className="flex items-start gap-2">
          <Checkbox className="mt-0.5" checked={includeNames} onCheckedChange={(value) => setIncludeNames(value === true)} />
          {t('Include all player names, including mine')}
        </label>
        <Button size="sm" onClick={copyLink}>{includeNames ? t('Copy link with names') : t('Copy link without names')}</Button>
      </PopoverContent>
    </Popover>
  );
}

/* Shared meta header used in visual + text views */
function MetaHeader({ hand }: { hand: HandDetail }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="text-[15px] font-bold text-text">
        {formatStakes(hand.stakes)}
      </span>
      <span className="text-[13px] text-text-muted">
        {formatDateTime(hand.played_at)}
        {' \u2022 '}
        {hand.table_size}-max
        {hand.table_name && <>{' \u2022 '}{hand.table_name}</>}
      </span>
      {hand.rit_boards > 1 && <RitBadge boards={hand.rit_boards} />}
      {hand.is_cashout && <CashoutBadge />}
    </div>
  );
}

export default function HandDrawer({
  handId,
  playerId,
  onClose,
  onPrev,
  onNext,
  onTagsChanged,
  onCloseAutoFocus,
  initialMode = 'visual',
  evBb,
}: {
  handId: string;
  /** The row's player (hand lists that mix players). */
  playerId?: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  /** After a mark / tag change in the drawer (the hand lists and the detail are refreshed already). */
  onTagsChanged?: () => void;
  /** Radix focus-restore hook: preventDefault() it to place focus yourself. */
  onCloseAutoFocus?: (event: Event) => void;
  /** View the drawer opens in (the replayer by default). */
  initialMode?: HandViewMode;
  /** The row's all-in EV (bb), shown on the result line when it differs from the result. */
  evBb?: number | null;
}) {
  // The shared detail cache (panel, quick replay, history dialog): j/k onto a hand seen there is instant.
  // Mark / tag changes patch and refresh that entry (useMarkHand); a saved note is written into it.
  const { data, isPending: loading } = useQuery(handDetailQuery(handId, playerId));
  const hand = useMemo<HandDetail | null>(() => (data ? { ...data, tags: data.tags ?? [] } : null), [data]);
  const [viewMode, setViewMode] = useState<ViewMode>(initialMode);
  // The drawer opens first and the replayer table mounts in a transition after it: rendering both in
  // the double-click's own task was an 80-90 ms block (layout of the whole new drawer, Radix size reads).
  const [replayerReady, setReplayerReady] = useState(false);
  useEffect(() => {
    startTransition(() => setReplayerReady(true));
  }, []);
  const [anonymized, setAnonymized] = useState(false);
  // The mark panel saves as it goes (each save patches and refreshes the cached detail)
  const [markOpen, setMarkOpen] = useState(false);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // A key some layer above already used (a seat popover's Escape) or typed inside a popover
      // (portaled to body) is not the drawer's: it must not close it or change the hand.
      if (e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('[data-radix-popper-content-wrapper]')) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); onNext(); }
      else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); onPrev(); }
      else if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setMarkOpen(true); }
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose, onPrev, onNext]);

  const displayHand = hand && anonymized ? anonymizeHand(hand) : hand;
  const owner = displayHand ? rowPlayer(displayHand.players, playerId) : undefined;
  const heroWonBb = owner?.won_bb ?? 0;

  return (
    <Sheet open={true} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" showCloseButton={false} onCloseAutoFocus={onCloseAutoFocus} className="w-full !max-w-none p-0 flex flex-col min-[904px]:w-[880px]">
        {/* Header */}
        <SheetHeader className="px-4 py-2.5 border-b border-border shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="sm" className="h-8 text-sm" onClick={onClose}>
                &times;
              </Button>
              <Button variant="outline" size="sm" className="h-8 text-sm" onClick={onPrev}>
                &#9668; {t('Prev')}
              </Button>
              <Button variant="outline" size="sm" className="h-8 text-sm" onClick={onNext}>
                {t('Next')} &#9658;
              </Button>
            </div>
            <div className="flex items-center gap-3">
              <SheetTitle className="text-[12px] text-text-muted font-mono font-normal">{handId}</SheetTitle>
              <Button
                variant="ghost"
                size="sm"
                className={`h-8 w-8 p-0 ${anonymized ? 'text-primary' : ''}`}
                onClick={() => setAnonymized((v) => !v)}
                title={anonymized ? t('Show real names') : t('Anonymize names')}
              >
                {anonymized ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
              <ShareHand key={handId} hand={hand} />
              <ToggleGroup
                type="single"
                value={viewMode}
                onValueChange={(v) => v && setViewMode(v as ViewMode)}
                className="gap-0"
              >
                <ToggleGroupItem value="visual" className="h-8 px-2.5 text-[12px]">{t('Visual')}</ToggleGroupItem>
                <ToggleGroupItem value="text" className="h-8 px-2.5 text-[12px]">{t('Text')}</ToggleGroupItem>
                <ToggleGroupItem value="raw" className="h-8 px-2.5 text-[12px]">{t('Raw')}</ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
        </SheetHeader>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-block">
          {loading ? (
            <p className="text-text-muted text-sm">{t('Loading…')}</p>
          ) : !hand ? (
            <p className="text-text-muted text-sm">{t('Hand not found.')}</p>
          ) : (
            <>
              {/* ── Raw view ─────────────────────────────────────── */}
              {viewMode === 'raw' ? (
                <>
                  <MetaHeader hand={hand} />
                  <pre className="text-[13px] font-mono text-text whitespace-pre-wrap break-words bg-surface rounded-lg p-4 border border-border/40 leading-relaxed">
                    {hand.raw_text || t('No raw text available.')}
                  </pre>
                  <div className="mt-4" />
                </>

              /* ── Visual view ───────────────────────────────────── */
              ) : viewMode === 'visual' ? (
                <>
                  <MetaHeader hand={hand} />
                  {/* Anonymized: no seat facts, they carry the real names, notes and markers */}
                  {replayerReady ? (
                    <HandReplayer hand={displayHand!} evBb={owner?.is_hero ? evBb : undefined} seatFacts={!anonymized} />
                  ) : (
                    <Skeleton className="h-96 w-full rounded" aria-busy />
                  )}
                  <div className="mt-4" />
                </>

              /* ── Text view ─────────────────────────────────────── */
              ) : (
                <>
                  <MetaHeader hand={hand} />

                  {/* Result first, then the streets in words, then the players */}
                  <div className="mb-2">
                    <HandResultLine wonBb={heroWonBb} evBb={evBb} isCashout={!!owner?.is_cashout} bbAmount={hand.bb_amount} stakes={hand.stakes} chips={isChipStakes(hand.stakes)} large />
                  </div>
                  <HandActionsDisplay actions={displayHand!.actions} board={displayHand!.board} extraBoards={displayHand!.extra_boards} owner={owner} />
                  <div className="mt-3 mb-4">
                    <HandPlayersTable players={plotPlayers(displayHand!, playerId)} />
                  </div>
                </>
              )}

              {/* ── Mark (all views): the one mark panel ─────────── */}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <MarkButton handId={hand.id} playerId={playerId} marked={hand.marked} tags={hand.tags ?? []} onOpenChange={(o) => { setMarkOpen(o); if (!o) onTagsChanged?.(); }} open={markOpen} />
                {(hand.tags ?? []).map((tag) => (
                  <TagChip key={tag.id} tag={tag} size="md" />
                ))}
              </div>

              {/* ── Notes (all views) ────────────────────────────── */}
              <HandNote key={hand.id} handId={hand.id} stored={hand.note} />
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
