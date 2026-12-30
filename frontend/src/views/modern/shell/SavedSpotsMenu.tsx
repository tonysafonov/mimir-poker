/**
 * The filter bar's saved spots: a list that opens a spot, and the dialogs around it (save, the work
 * on a spot with before and since, its hands, a review note, sharing as a file or a code). The
 * document is one per workspace and travels whole (lib/spots/types.ts), so writes run one at a time
 * over the latest copy; the rules live in lib/spots/saved.ts and this file only draws them.
 */
import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Bookmark, Copy, Download, FileInput, NotebookPen, Plus, Share2, SlidersHorizontal, Star, Trash2, X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { CardPair } from '@/components/hands/CardDisplay';
import { HandAttachContext, type HandAttach } from '@/components/hands/hand-attach-context';
import { StatNumber } from '@/components/reports/tabs/StatsTab';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkspace, type Checkpoint } from '@/contexts/WorkspaceContext';
import { getHands, getHeroes } from '@/lib/api';
import { spotTreeOptions } from '@/lib/focus/api';
import { SPOTS_PATH, focusStartRequest, focusTreeRequest, rankFocus } from '@/lib/focus/rank';
import StudyLink from '../training/StudyLink';
import { formatCheckpointDateTime, formatDateTime, grouped, handCount, plural, signed, toneClass, winningsTone } from '@/lib/format';
import { pillLabel, type ModernFilter } from '@/lib/modern/filter';
import { targetLabel } from '@/lib/players/target';
import type { SessionType } from '@/lib/players/types';
import { queryKeys } from '@/lib/query-keys';
import { spotQuery } from '@/lib/reports/queries';
import type { SpotResponse, SpotStat, Step } from '@/lib/reports/types';
import { stripUiFields } from '@/lib/reports/steps';
import { attachedHandsQuery, markedSpotHandsQuery, putSavedSpots, savedSpotsQuery } from '@/lib/spots/api';
import { pathFromSearch, searchWithPath, takeSpotPath } from '@/lib/spots/spot-path-state';
import { keepItems, keepLine, reviewNoteFileName, reviewNoteText, type ReviewNoteSpot } from '@/lib/spots/review-note';
import {
  activeNotice, activeSpots, addSpot, attachHand, clearWork, detachHand, editSpot, finishWork, importSpots, isOpenSpot, localSteps, otherActive,
  pickHand, readSpotText, removeSpot, resumeWork, saveBlock, setTarget, shareBlock, sharePayload, situationName, situationSteps, spotCode, stepsSaveBlock,
  spotFileName, spotFileText, spotFull, spotHandRows, spotHandTarget, spotSituation, SPOT_FULL_MESSAGE, SPOT_TEXT_LIMIT, startWork, workFigures, workPeriods, workSample,
  type WorkPeriods,
} from '@/lib/spots/saved';
import { SAVED_SPOT_LIMITS, type SavedSpot, type SavedSpotsDoc } from '@/lib/spots/types';
import { t } from '@/lib/i18n';
import { cn, formatStakes } from '@/lib/utils';
import { useFilterNavigate, useModernFilter } from '../filter/FilterContext';

const HandDrawer = lazy(() => import('@/components/hands/HandDrawer'));

const EMPTY_DOC: SavedSpotsDoc = { spots: [] };
const SESSION_WORDS: Record<SessionType, string> = { cash: t('Cash'), tournament: t('Tournament') };
/** The Select's value for "count from now", next to the checkpoints' ids. */
const FROM_NOW = 'now';

type Change = (doc: SavedSpotsDoc) => SavedSpotsDoc;
type Update = (change: Change, done?: () => void) => void;

type Panel =
  | { kind: 'save' }
  | { kind: 'spot'; id: number }
  | { kind: 'note' }
  | { kind: 'share'; ids: number[] }
  | { kind: 'import' };

const errorText = (e: unknown) => (e instanceof Error ? e.message : undefined);

/** The document and its one way of changing: each change runs over the latest stored copy. */
function useSavedSpots(workspaceId: number): { doc: SavedSpotsDoc; update: Update; read: UseQueryResult<SavedSpotsDoc> } {
  const queryClient = useQueryClient();
  const read = useQuery(savedSpotsQuery(workspaceId));
  const { mutateAsync } = useMutation({
    scope: { id: `saved-spots-${workspaceId}` },
    mutationFn: async (change: Change) => {
      const current = await queryClient.ensureQueryData(savedSpotsQuery(workspaceId));
      const next = change(current);
      return next === current ? current : putSavedSpots(workspaceId, next);
    },
    onSuccess: (doc) => queryClient.setQueryData(queryKeys.savedSpots(workspaceId), doc),
    onError: (e) => toast.error(t('Could not save'), { description: errorText(e) }),
  });
  const update = useCallback<Update>((change, done) => {
    void mutateAsync(change).then(() => done?.(), () => undefined);
  }, [mutateAsync]);
  return { doc: read.data ?? EMPTY_DOC, update, read };
}

/** Offers the spots being worked on to every hand row's menu. Goes inside `ModernFilterProvider`, around the tabs. */
export function ModernSavedSpotsProvider({ children }: { children: ReactNode }) {
  const { workspaceId } = useModernFilter();
  const { doc, update } = useSavedSpots(workspaceId);
  const value = useMemo<HandAttach>(() => ({
    spots: activeSpots(doc),
    attach: (spotId, handId) => {
      const spot = doc.spots.find((s) => s.id === spotId);
      if (spot && spotFull(spot)) toast.error(SPOT_FULL_MESSAGE);
      else update((d) => attachHand(d, spotId, handId), () => toast.success(t('Hand attached')));
    },
  }), [doc, update]);
  return <HandAttachContext.Provider value={value}>{children}</HandAttachContext.Provider>;
}

function downloadText(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch (e) {
    toast.error(t('Could not copy'), { description: errorText(e) });
  }
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      {children}
      {hint && <span className="text-subtle-foreground">{hint}</span>}
    </label>
  );
}

// ── Before and since ──────────────────────────────────────────────────────────────────────

function SampleCell({ query }: { query: UseQueryResult<SpotResponse> }) {
  if (query.isPending) return <Skeleton className="h-4 w-24" />;
  if (!query.data) return <span className="text-subtle-foreground">{t('Could not read')}</span>;
  const sample = workSample(query.data);
  return (
    <span className="flex flex-col" title={sample.hint}>
      <span>{handCount(sample.hands, grouped)}</span>
      <span className="text-label text-muted-foreground">{sample.label}</span>
    </span>
  );
}

const FigureCell = ({ stat }: { stat: SpotStat | null }) => (stat ? <StatNumber stat={stat} /> : <span className="text-subtle-foreground">--</span>);

function PeriodTable({ periods }: { periods: WorkPeriods }) {
  const before = useQuery(spotQuery(periods.before));
  const since = useQuery(spotQuery(periods.since));
  const figures = workFigures(before.data, since.data);
  const { at, checkpoint_name: checkpoint, checkpoint_lost: lost } = periods.moment;
  return (
    <div className="flex flex-col gap-1">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead />
            <TableHead>{t('Before')}</TableHead>
            <TableHead>{t('Since')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="text-muted-foreground">{t('Hands')}</TableCell>
            <TableCell><SampleCell query={before} /></TableCell>
            <TableCell><SampleCell query={since} /></TableCell>
          </TableRow>
          {figures.map((f) => (
            <TableRow key={f.id}>
              <TableCell className="text-muted-foreground">{f.caption}</TableCell>
              <TableCell><FigureCell stat={f.before} /></TableCell>
              <TableCell><FigureCell stat={f.since} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-subtle-foreground">
        {t('Split at {time}', { time: formatCheckpointDateTime(at) })}{checkpoint !== null && t(', checkpoint {name}', { name: checkpoint })}
        {lost && t(', the start time: its checkpoint was deleted')}. {t("The bar's player, stakes, game type and clean view apply; its date does not.")}
      </p>
    </div>
  );
}

function BeforeSince({ spot }: { spot: SavedSpot }) {
  const { filter, workspaceId } = useModernFilter();
  const { checkpoints } = useWorkspace();
  const periods = useMemo(() => workPeriods(filter, spot, workspaceId, new Date(), checkpoints), [filter, spot, workspaceId, checkpoints]);
  return periods && <PeriodTable periods={periods} />;
}

// ── The work on a spot ────────────────────────────────────────────────────────────────────

function StartFrom({ value, onChange, checkpoints }: { value: string; onChange: (v: string) => void; checkpoints: readonly Checkpoint[] }) {
  return (
    <Field label={t('Count from')}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" aria-label={t('Count from')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FROM_NOW}>{t('Now')}</SelectItem>
          {checkpoints.map((c) => (
            <SelectItem key={c.id} value={String(c.id)}>{c.name}, {formatCheckpointDateTime(c.checkpoint_at)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function WorkTab({ spot, doc, update }: { spot: SavedSpot; doc: SavedSpotsDoc; update: Update }) {
  const { checkpoints } = useWorkspace();
  const { work, id } = spot;
  const [target, setTargetText] = useState(work?.target ?? '');
  const [date, setDate] = useState(work?.target_date ?? '');
  const [from, setFrom] = useState(FROM_NOW);
  const others = otherActive(doc, id);
  const start = (alongside: boolean) => {
    const checkpoint = checkpoints.find((c) => String(c.id) === from) ?? null;
    update((d) => startWork(d, id, new Date(), { checkpoint, alongside, target, target_date: date }));
  };
  const saveTarget = () => {
    if (work && (target.trim() !== (work.target ?? '') || date.trim() !== (work.target_date ?? ''))) update((d) => setTarget(d, id, target, date));
  };
  const begin = work ? (alongside: boolean) => update((d) => resumeWork(d, id, { alongside })) : start;
  const beginWord = work ? t('Resume') : t('Start work');
  return (
    <div className="flex flex-col gap-3">
      {work && <BeforeSince spot={spot} />}
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Target')} hint={t('Your own words. Optional.')}>
          <Input value={target} maxLength={SAVED_SPOT_LIMITS.MAX_TARGET} onChange={(e) => setTargetText(e.target.value)} onBlur={saveTarget} />
        </Field>
        <Field label={t('By when')} hint={t('As you want to read it. Optional.')}>
          <Input value={date} maxLength={SAVED_SPOT_LIMITS.MAX_TARGET} onChange={(e) => setDate(e.target.value)} onBlur={saveTarget} />
        </Field>
      </div>
      {!work && <StartFrom value={from} onChange={setFrom} checkpoints={checkpoints} />}
      {work?.status !== 'active' && others.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {others.length > 1
            ? t('{names} are in progress. One spot at a time is the default.', { names: others.map((s) => s.name).join(', ') })
            : t('{names} is in progress. One spot at a time is the default.', { names: others.map((s) => s.name).join(', ') })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {work?.status === 'active' ? (
          <Button size="sm" onClick={() => update((d) => finishWork(d, id))}>{t('Mark done')}</Button>
        ) : (
          <>
            <Button size="sm" onClick={() => begin(false)}>{others.length > 0 ? (others.length > 1 ? t('{action}, mark the others done', { action: beginWord }) : t('{action}, mark the other done', { action: beginWord })) : beginWord}</Button>
            {others.length > 0 && <Button size="sm" variant="outline" onClick={() => begin(true)}>{t('{action} alongside', { action: beginWord })}</Button>}
          </>
        )}
        {work && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => update((d) => clearWork(d, id))}>{t('Clear work')}</Button>}
      </div>
    </div>
  );
}

// ── Hands of a spot ───────────────────────────────────────────────────────────────────────

function AttachByNumber({ spot, filter, update }: { spot: SavedSpot; filter: ModernFilter; update: Update }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const full = spotFull(spot);
  const attach = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const found = await getHands({ search: text.trim(), per_page: 2, ...spotHandTarget(filter, spot) });
      const hand = pickHand(found.hands, found.total, text);
      if (hand) {
        update((d) => attachHand(d, spot.id, hand.id));
        setText('');
      } else setProblem(found.total > 1 ? t('Several hands match: type the whole number.') : t("No such hand among this player's hands."));
    } catch (e) {
      setProblem(errorText(e) ?? t('Could not look the hand up.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-1" onSubmit={(e) => { e.preventDefault(); void attach(); }}>
      <div className="flex gap-2">
        <Input value={text} placeholder={t('Hand number')} aria-label={t('Hand number')} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="sm" variant="outline" disabled={busy || full || !text.trim()}>{t('Attach')}</Button>
      </div>
      {full && <p className="text-xs text-subtle-foreground">{SPOT_FULL_MESSAGE}</p>}
      {problem && <p className="text-xs text-destructive">{problem}</p>}
    </form>
  );
}

function HandsTab({ spot, update }: { spot: SavedSpot; update: Update }) {
  const { filter, workspaceId } = useModernFilter();
  const target = useMemo(() => spotHandTarget(filter, spot), [filter, spot]);
  const attached = useQuery({ ...attachedHandsQuery(workspaceId, spot.hand_ids, target), enabled: spot.hand_ids.length > 0 });
  const marked = useQuery(markedSpotHandsQuery(spot, target));
  const { rows, missing } = spotHandRows(spot.hand_ids, attached.data ?? [], marked.data?.hands ?? []);
  const [shown, setShown] = useState<number | null>(null);
  const hand = shown === null ? undefined : rows[shown]?.hand;
  const loading = marked.isPending || (spot.hand_ids.length > 0 && attached.isPending);
  const moreMarked = (marked.data?.total ?? 0) - (marked.data?.hands.length ?? 0);
  return (
    <div className="flex flex-col gap-2">
      <AttachByNumber spot={spot} filter={filter} update={update} />
      {loading && <Skeleton className="h-16 w-full" />}
      {!loading && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('No hands yet. Attach one by its number, or mark hands in this spot: they show here.')}</p>
      )}
      {rows.length > 0 && (
        <ScrollArea className="max-h-72">
          <ul className="flex flex-col">
            {rows.map((row, i) => (
              <li key={row.hand.id} className="flex items-center gap-2 rounded-control px-1 hover:bg-overlay-hover">
                <button
                  type="button"
                  onClick={() => setShown(i)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-control py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CardPair card1={row.hand.card1} card2={row.hand.card2} />
                  <span className="w-10 shrink-0 text-muted-foreground">{row.hand.position}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{formatStakes(row.hand.stakes)}, {formatDateTime(row.hand.played_at)}</span>
                  <span className={cn('shrink-0', toneClass(winningsTone(row.hand.won_bb)))}>{signed(row.hand.won_bb, 1)} bb</span>
                </button>
                {row.marked && <Star className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('Marked')} />}
                {row.attached ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('Detach hand {id}', { id: row.hand.id })} onClick={() => update((d) => detachHand(d, spot.id, row.hand.id))}>
                    <X aria-hidden />
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" disabled={spotFull(spot)} title={spotFull(spot) ? SPOT_FULL_MESSAGE : undefined} onClick={() => update((d) => attachHand(d, spot.id, row.hand.id))}>{t('Attach')}</Button>
                )}
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      {moreMarked > 0 && <p className="text-xs text-subtle-foreground">{t('{hands} more marked in this spot: see Hands, Marked.', { hands: handCount(moreMarked, grouped) })}</p>}
      {missing > 0 && <p className="text-xs text-subtle-foreground">{t('{hands} attached but not found for this player.', { hands: handCount(missing, grouped) })}</p>}
      {hand && (
        <Suspense fallback={null}>
          <HandDrawer
            handId={hand.id}
            playerId={hand.player_id}
            evBb={hand.all_in_ev_bb}
            onClose={() => setShown(null)}
            onPrev={() => setShown((i) => (i === null ? i : Math.max(0, i - 1)))}
            onNext={() => setShown((i) => (i === null ? i : Math.min(rows.length - 1, i + 1)))}
          />
        </Suspense>
      )}
    </div>
  );
}

// ── One spot ──────────────────────────────────────────────────────────────────────────────

function DetailsTab({ spot, update, onShare, onClose }: { spot: SavedSpot; update: Update; onShare: () => void; onClose: () => void }) {
  const [name, setName] = useState(spot.name);
  const [note, setNote] = useState(spot.note ?? '');
  const [deleting, setDeleting] = useState(false);
  const save = () => {
    if (name.trim() !== spot.name || note.trim() !== (spot.note ?? '')) update((d) => editSpot(d, spot.id, { name, note }));
  };
  return (
    <div className="flex flex-col gap-3">
      <Field label={t('Name')}>
        <Input value={name} maxLength={SAVED_SPOT_LIMITS.MAX_NAME} onChange={(e) => setName(e.target.value)} onBlur={save} />
      </Field>
      <Field label={t('Note')}>
        <Textarea value={note} rows={4} maxLength={SAVED_SPOT_LIMITS.MAX_NOTE} onChange={(e) => setNote(e.target.value)} onBlur={save} />
      </Field>
      <p className="text-xs text-muted-foreground">
        {SESSION_WORDS[spot.session_type]}: {spot.steps.map(pillLabel).join(' · ')}
      </p>
      <div className="flex items-center gap-2">
        <StudyLink spot={spot} onOpen={onClose} />
        <Button size="sm" variant="outline" onClick={onShare}><Share2 aria-hidden />{t('Share…')}</Button>
        {deleting ? (
          <>
            <Button size="sm" variant="destructive" className="ml-auto" onClick={() => update((d) => removeSpot(d, spot.id), onClose)}>{t('Delete this spot')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(false)}>{t('Keep it')}</Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDeleting(true)}><Trash2 aria-hidden />{t('Delete')}</Button>
        )}
      </div>
    </div>
  );
}

function SpotDialog({ spot, doc, update, onShare, onClose }: { spot: SavedSpot; doc: SavedSpotsDoc; update: Update; onShare: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="truncate">{spot.name}</DialogTitle>
          <DialogDescription className="truncate">{situationName(spot.steps)}</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="work">
          <TabsList>
            <TabsTrigger value="work">{t('Work')}</TabsTrigger>
            <TabsTrigger value="hands">{t('Hands')}</TabsTrigger>
            <TabsTrigger value="details">{t('Details')}</TabsTrigger>
          </TabsList>
          <TabsContent value="work"><WorkTab spot={spot} doc={doc} update={update} /></TabsContent>
          <TabsContent value="hands"><HandsTab spot={spot} update={update} /></TabsContent>
          <TabsContent value="details"><DetailsTab spot={spot} update={update} onShare={onShare} onClose={onClose} /></TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function SaveDialog({ steps, sessionType, update, onClose }: { steps: Step[]; sessionType: SessionType; update: Update; onClose: () => void }) {
  const [name, setName] = useState(() => situationName(steps));
  const [note, setNote] = useState('');
  const save = () => update((d) => addSpot(d, { name, steps, session_type: sessionType, note }, new Date()), onClose);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <DialogHeader>
            <DialogTitle>{t('Save this spot')}</DialogTitle>
            <DialogDescription>{t('Keeps the situation. Dates, stakes and the player stay as they are on the bar when you open it.')}</DialogDescription>
          </DialogHeader>
          <Field label={t('Name')}>
            <Input value={name} autoFocus maxLength={SAVED_SPOT_LIMITS.MAX_NAME} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('Note')}>
            <Textarea value={note} rows={3} maxLength={SAVED_SPOT_LIMITS.MAX_NOTE} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!name.trim()}>{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Save this spot" outside the bar (the Spots panel): saves the given steps (the steps kept on the
 * bar and the Spots path), with the same dialog as the bar's. The saved list stays in the bar.
 */
export function SaveSpotButton({ steps }: { steps: readonly Step[] }) {
  const { workspaceId, sessionType } = useModernFilter();
  const { doc, update } = useSavedSpots(workspaceId);
  const [open, setOpen] = useState(false);
  const clean = useMemo(() => stripUiFields(steps), [steps]);
  const block = stepsSaveBlock(clean.length, doc);
  return (
    <>
      {/* a disabled button takes no pointer: its reason sits on a wrapper */}
      <span title={block ?? t('Keep this spot in the saved list on the bar')} className="inline-flex">
        <Button variant="ghost" size="sm" disabled={block !== null} onClick={() => setOpen(true)}>
          <Star aria-hidden />
          {t('Save this spot')}
        </Button>
      </span>
      {open && <SaveDialog steps={clean} sessionType={sessionType} update={update} onClose={() => setOpen(false)} />}
    </>
  );
}

// ── Picking several spots ─────────────────────────────────────────────────────────────────

function SpotPicker({ spots, picked, onChange, blockOf }: {
  spots: readonly SavedSpot[];
  picked: ReadonlySet<number>;
  onChange: (next: Set<number>) => void;
  blockOf?: (spot: SavedSpot) => string | null;
}) {
  const toggle = (id: number, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    onChange(next);
  };
  return (
    <ScrollArea className="max-h-48">
      <ul className="flex flex-col gap-1">
        {spots.map((spot) => {
          const block = blockOf?.(spot) ?? null;
          return (
            <li key={spot.id}>
              <label className="flex items-center gap-2 text-sm" title={block ?? undefined}>
                <Checkbox checked={picked.has(spot.id)} disabled={block !== null} onCheckedChange={(on) => toggle(spot.id, on === true)} />
                <span className={cn('truncate', block !== null && 'text-subtle-foreground')}>{spot.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </ScrollArea>
  );
}

// ── Review note ───────────────────────────────────────────────────────────────────────────

async function noteSpot(queryClient: QueryClient, filter: ModernFilter, spot: SavedSpot, workspaceId: number, now: Date, checkpoints: readonly Checkpoint[]): Promise<ReviewNoteSpot> {
  const periods = workPeriods(filter, spot, workspaceId, now, checkpoints);
  const target = spotHandTarget(filter, spot);
  const [before, since, attached, marked] = await Promise.all([
    periods && queryClient.fetchQuery(spotQuery(periods.before)),
    periods && queryClient.fetchQuery(spotQuery(periods.since)),
    spot.hand_ids.length > 0 ? queryClient.fetchQuery(attachedHandsQuery(workspaceId, spot.hand_ids, target)) : [],
    queryClient.fetchQuery(markedSpotHandsQuery(spot, target)),
  ]);
  return {
    spot, moment: periods?.moment ?? null, before, since,
    hands: spotHandRows(spot.hand_ids, attached, marked.hands),
    more_marked: marked.total - marked.hands.length,
  };
}

function NoteDialog({ doc, onClose }: { doc: SavedSpotsDoc; onClose: () => void }) {
  const { filter, query, sessionType, workspaceId } = useModernFilter();
  const { checkpoints } = useWorkspace();
  const queryClient = useQueryClient();
  const heroes = useQuery({ queryKey: queryKeys.heroes(workspaceId), queryFn: () => getHeroes(workspaceId), staleTime: 60_000 });
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(activeSpots(doc).map((s) => s.id)));
  const [keep, setKeep] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Focus's Keep list under the filter on the bar, added to what is typed. Cash only: tournament
  // Focus has no such list
  const addFocusKeep = async () => {
    setBusy(true);
    try {
      const trees = await Promise.all([
        queryClient.fetchQuery(spotTreeOptions('start', focusStartRequest(query))),
        queryClient.fetchQuery(spotTreeOptions('pot', focusTreeRequest(query, 'pot'))),
      ]);
      const lines = rankFocus(trees).keep.map((s) => keepLine(s.node));
      if (lines.length === 0) toast.info(t('Focus has no spots to keep under this filter'));
      setKeep((typed) => [typed.trim(), ...lines].filter(Boolean).join('\n'));
    } catch (e) {
      toast.error(t('Could not read Focus'), { description: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const build = async () => {
    setBusy(true);
    try {
      const now = new Date();
      const spots: ReviewNoteSpot[] = [];
      for (const spot of doc.spots) {
        if (picked.has(spot.id)) spots.push(await noteSpot(queryClient, filter, spot, workspaceId, now, checkpoints));
      }
      const player = filter.player ? targetLabel(filter.player) : heroes.data?.active?.username ?? null;
      setText(reviewNoteText({ date: now, player, spots, keep: keepItems(keep) }));
    } catch (e) {
      toast.error(t('Could not build the note'), { description: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Review note')}</DialogTitle>
          <DialogDescription>{t('Plain text: the spots with their target, before and since, and hands, then what stays as it is.')}</DialogDescription>
        </DialogHeader>
        {text === null ? (
          <div className="flex flex-col gap-3">
            {doc.spots.length > 0 && <SpotPicker spots={doc.spots} picked={picked} onChange={setPicked} />}
            <Field label={t('Keep')} hint={t('What stays as it is, one per line.')}>
              <Textarea value={keep} rows={3} onChange={(e) => setKeep(e.target.value)} />
            </Field>
            {sessionType === 'cash' && (
              <div>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void addFocusKeep()}>{t("Add Focus's Keep list")}</Button>
              </div>
            )}
          </div>
        ) : (
          <Textarea readOnly value={text} rows={16} aria-label={t('Review note')} className="max-h-96 text-xs" />
        )}
        <DialogFooter>
          {text === null ? (
            <Button disabled={busy || (picked.size === 0 && !keep.trim())} onClick={() => void build()}>{busy ? t('Reading…') : t('Build note')}</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setText(null)}>{t('Back')}</Button>
              <Button variant="outline" onClick={() => void copyText(text, t('Note copied'))}><Copy aria-hidden />{t('Copy')}</Button>
              <Button onClick={() => downloadText(text, reviewNoteFileName(new Date()), 'text/plain')}><Download aria-hidden />{t('Save as text')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Sharing ───────────────────────────────────────────────────────────────────────────────

function ShareDialog({ doc, initial, onClose }: { doc: SavedSpotsDoc; initial: readonly number[]; onClose: () => void }) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(initial));
  const [name, setName] = useState('');
  const spots = doc.spots.filter((s) => picked.has(s.id));
  const payload = sharePayload(name, spots);
  const leftOut = spots.reduce((n, s) => n + localSteps(s), 0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Share spots')}</DialogTitle>
          <DialogDescription>{t("A file or a code holds each spot's name and situation. Work, notes and hands stay here.")}</DialogDescription>
        </DialogHeader>
        <SpotPicker spots={doc.spots} picked={picked} onChange={setPicked} blockOf={shareBlock} />
        {spots.length > 1 && (
          <Field label={t('Name of the set')}>
            <Input value={name} maxLength={SAVED_SPOT_LIMITS.MAX_NAME} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        {leftOut > 0 && <p className="text-xs text-muted-foreground">{t('Steps naming a table, tournament or player of this database are left out ({n}).', { n: grouped(leftOut) })}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={!payload} onClick={() => payload && void copyText(spotCode(payload), t('Spot code copied'))}><Copy aria-hidden />{t('Copy code')}</Button>
          <Button disabled={!payload} onClick={() => payload && downloadText(spotFileText(payload), spotFileName(payload), 'application/json')}><Download aria-hidden />{t('Save file')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportDialog({ doc, update, onClose }: { doc: SavedSpotsDoc; update: Update; onClose: () => void }) {
  const [text, setText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const read = useMemo(() => (text.trim() ? readSpotText(text) : null), [text]);
  const entries = read?.ok ? read.entries : null;
  const preview = useMemo(() => (entries ? importSpots(doc, entries, new Date()) : null), [doc, entries]);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > SPOT_TEXT_LIMIT) toast.error(t('This is too long for a spot file.'));
    else setText(await file.text());
    if (fileRef.current) fileRef.current.value = '';
  };
  const run = () => {
    if (!entries || !preview) return;
    update((d) => importSpots(d, entries, new Date()).doc, () => {
      toast.success(t('Added {n} {spots}', { n: preview.added, spots: plural(preview.added, 'spot') }));
      onClose();
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Add shared spots')}</DialogTitle>
          <DialogDescription>{t("Paste a spot code or a file's text, or pick a file. A spot comes with its situation only.")}</DialogDescription>
        </DialogHeader>
        <Textarea value={text} rows={5} aria-label={t('Spot code or file text')} placeholder="mimir-spot:…" className="max-h-48 font-mono text-xs" onChange={(e) => setText(e.target.value)} />
        <div>
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileInput aria-hidden />{t('Pick a file…')}</Button>
          <input ref={fileRef} type="file" accept=".json" className="hidden" aria-label={t('Spot file')} onChange={(e) => void onFile(e.target.files?.[0])} />
        </div>
        {read && !read.ok && <p className="text-sm text-destructive">{read.error}</p>}
        {read?.ok && preview && (
          <div className="flex flex-col gap-1 text-sm">
            {read.set_name && <p className="text-foreground">{read.set_name}</p>}
            {read.entries.length > 0 && (
              <ScrollArea className="max-h-32">
                <ul className="text-muted-foreground">{read.entries.map((e, i) => <li key={i} className="truncate">{e.name}</li>)}</ul>
              </ScrollArea>
            )}
            {preview.repeats > 0 && <p className="text-xs text-muted-foreground">{t('Already saved: {n}.', { n: grouped(preview.repeats) })}</p>}
            {preview.over > 0 && <p className="text-xs text-muted-foreground">{t('Over the limit of {limit} spots: {n} not added.', { limit: grouped(SAVED_SPOT_LIMITS.MAX_SPOTS), n: grouped(preview.over) })}</p>}
            {read.left_out > 0 && <p className="text-xs text-muted-foreground">{t("Steps of the sender's database left out: {n}.", { n: grouped(read.left_out) })}</p>}
            {read.skipped.map((s, i) => <p key={i} className="text-xs text-muted-foreground">{t('Not added, {name}: {reason}', { name: s.name, reason: s.reason })}</p>)}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button disabled={!preview || preview.added === 0} onClick={run}>{t('Add')}{preview && preview.added > 0 ? ` ${preview.added}` : ''}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── The menu ──────────────────────────────────────────────────────────────────────────────

function ListRow({ spot, open, onOpen, onDetails }: { spot: SavedSpot; open: boolean; onOpen: () => void; onDetails: () => void }) {
  const status = spot.work?.status;
  return (
    <li className={cn('flex items-center gap-1 rounded-control hover:bg-overlay-hover', open && 'bg-overlay-selected')}>
      <button
        type="button"
        onClick={onOpen}
        title={situationName(spot.steps)}
        className="flex min-w-0 flex-1 flex-col rounded-control px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate text-sm text-foreground">{spot.name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {status === 'active' ? t('In progress') : status === 'done' ? t('Done') : SESSION_WORDS[spot.session_type]}
          {spot.work?.target && `: ${spot.work.target}`}
        </span>
      </button>
      <Button variant="ghost" size="icon-sm" aria-label={t('Work on {name}', { name: spot.name })} onClick={onDetails}>
        <SlidersHorizontal aria-hidden />
      </Button>
    </li>
  );
}

export default function SavedSpotsMenu() {
  const { filter, workspaceId, sessionType, openSpot } = useModernFilter();
  const { pathname, search, hash, state } = useLocation();
  const navigate = useFilterNavigate();
  // On Spots the spot becomes the columns' path (`?spot=`), the steps before it the bar's: one
  // click, one history entry (the filter's step and the URL's land on the same new entry)
  const openSaved = (situation: ReturnType<typeof spotSituation>) => {
    const taken = pathname === SPOTS_PATH ? takeSpotPath(situation.steps) : null;
    openSpot(taken ? { ...situation, steps: taken.kept } : situation);
    if (taken) navigate({ pathname, search: searchWithPath(search, taken.moved, workspaceId), hash }, { state });
  };
  const { doc, update, read } = useSavedSpots(workspaceId);
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const show = (next: Panel) => {
    setOpen(false);
    setPanel(next);
  };
  const close = () => setPanel(null);

  const active = activeSpots(doc);
  const notice = activeNotice(doc);
  // On Spots the screen shows the bar's pills and the path, not the spot pill (lib/spots/saved.ts shownSituation)
  const spotsPath = pathname === SPOTS_PATH ? pathFromSearch(search, workspaceId)?.steps ?? [] : null;
  const blocked = saveBlock(filter, doc, spotsPath);
  const list = [...active, ...doc.spots.filter((s) => s.work?.status !== 'active')];
  const shownSpot = panel?.kind === 'spot' ? doc.spots.find((s) => s.id === panel.id) : undefined;
  const saveButton = (
    <Button size="sm" variant="outline" disabled={blocked !== null} onClick={() => show({ kind: 'save' })}>
      <Plus aria-hidden />{t('Save this spot…')}
    </Button>
  );

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-6 max-w-56 gap-1 px-1.5 text-xs text-muted-foreground" aria-label={t('Saved spots')}>
            <Bookmark className="size-3.5" aria-hidden />
            <span className="truncate">{active.length === 1 ? active[0].name : active.length > 1 ? t('{n} in progress', { n: active.length }) : t('Saved spots')}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-96 flex-col gap-2 p-2">
          {notice && <p className="px-2 text-xs text-muted-foreground">{notice}</p>}
          {(doc.unreadable ?? 0) > 0 && (
            <p className="px-2 text-xs text-muted-foreground">
              {t("{n} saved {spots} can't be read by this version. They stay stored, and come back once a version reads them.", { n: grouped(doc.unreadable ?? 0), spots: plural(doc.unreadable ?? 0, 'spot') })}
            </p>
          )}
          {read.isError && read.data === undefined ? (
            <div role="alert" className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
              <span>{t("Couldn't read your saved spots. {error}", { error: errorText(read.error) ?? '' })}</span>
              <Button variant="outline" size="xs" onClick={() => void read.refetch()}>{t('Try again')}</Button>
            </div>
          ) : read.isPending ? (
            <Skeleton className="mx-2 h-row" />
          ) : list.length === 0 ? (
            <p className="px-2 py-1 text-sm text-muted-foreground">{t('No saved spots yet. Narrow the filter to a situation and save it to come back to it.')}</p>
          ) : (
            <ScrollArea className="max-h-72">
              <ul className="flex flex-col">
                {list.map((spot) => (
                  <ListRow
                    key={spot.id}
                    spot={spot}
                    open={isOpenSpot(filter, spot, spotsPath)}
                    onOpen={() => {
                      openSaved(spotSituation(spot, sessionType));
                      setOpen(false);
                    }}
                    onDetails={() => show({ kind: 'spot', id: spot.id })}
                  />
                ))}
              </ul>
            </ScrollArea>
          )}
          <div className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
            {blocked === null ? saveButton : (
              <Tooltip>
                <TooltipTrigger asChild><span tabIndex={0}>{saveButton}</span></TooltipTrigger>
                <TooltipContent>{blocked}</TooltipContent>
              </Tooltip>
            )}
            <Button size="sm" variant="ghost" onClick={() => show({ kind: 'note' })}><NotebookPen aria-hidden />{t('Review note…')}</Button>
            <Button size="sm" variant="ghost" disabled={doc.spots.length === 0} onClick={() => show({ kind: 'share', ids: active.map((s) => s.id) })}><Share2 aria-hidden />{t('Share…')}</Button>
            <Button size="sm" variant="ghost" onClick={() => show({ kind: 'import' })}><FileInput aria-hidden />{t('Add shared…')}</Button>
          </div>
        </PopoverContent>
      </Popover>
      {panel?.kind === 'save' && <SaveDialog steps={situationSteps(filter, spotsPath)} sessionType={sessionType} update={update} onClose={close} />}
      {shownSpot && (
        <SpotDialog
          key={shownSpot.id}
          spot={shownSpot}
          doc={doc}
          update={update}
          onShare={() => setPanel({ kind: 'share', ids: [shownSpot.id] })}
          onClose={close}
        />
      )}
      {panel?.kind === 'note' && <NoteDialog doc={doc} onClose={close} />}
      {panel?.kind === 'share' && <ShareDialog doc={doc} initial={panel.ids} onClose={close} />}
      {panel?.kind === 'import' && <ImportDialog doc={doc} update={update} onClose={close} />}
    </>
  );
}
