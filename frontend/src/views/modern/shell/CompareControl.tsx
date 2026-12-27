/**
 * The filter bar's comparison: what the second number is. The own past comes first, then the
 * field, then regulars behind their gate, then anyone else, and a reference file. Every closed
 * entry says why. Model: lib/modern/compare.ts; reports read the result through
 * components/reports/compare-context.ts, which `ModernCompareProvider` feeds.
 *
 * A reference file's numbers stay out of the filter: they would otherwise travel in `?f=` links.
 * It is kept per workspace beside it (lib/reference-file.ts), and the two never apply together.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, GitCompareArrows } from 'lucide-react';
import { toast } from 'sonner';
import DatePeriodPopoverBody from '@/components/date-filter/DatePeriodPopoverBody';
import { CompareContext, useCompare, type CompareState } from '@/components/reports/compare-context';
import PlayerDialog from '@/components/reports/PlayerDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getCheckpoints } from '@/lib/api';
import { generalQueryKey, getGeneral, type GeneralFilterParams } from '@/lib/api-general';
import { getSpotTree } from '@/lib/focus/api';
import type { SpotTreeQuery } from '@/lib/focus/types';
import {
  REGULARS_TOURNAMENT, compareBlock, compareOptions, compareSource, isDeadCheckpoint, localDay, periodTarget, plainChain, referenceSource,
  regularsGate, type CompareOption, type RegularsGate,
} from '@/lib/modern/compare';
import type { CompareTarget } from '@/lib/modern/filter';
import { targetOf } from '@/lib/players/target';
import { queryKeys } from '@/lib/query-keys';
import { HEAVY_QUERY } from '@/lib/query-policy';
import {
  NO_REFERENCE, REFERENCE_FILE_NAME, REFERENCE_LIMITS, buildReference, parseReference, parseStoredReference, referenceBlock, referenceStorageKey,
  serializeReference, serializeStoredReference, type ReferenceFile, type StoredReference,
} from '@/lib/reference-file';
import { stepOfPeriod, stripUiFields, type DatePeriod } from '@/lib/reports/steps';
import { cn } from '@/lib/utils';
import { useModernFilter } from '../filter/FilterContext';
import { t } from '@/lib/i18n';

const CONTROL = 'h-6 gap-1 px-1.5 text-xs font-normal text-muted-foreground';

function readReference(workspaceId: number): StoredReference {
  try {
    return parseStoredReference(localStorage.getItem(referenceStorageKey(workspaceId)));
  } catch {
    return NO_REFERENCE;
  }
}

function writeReference(workspaceId: number, stored: StoredReference) {
  try {
    if (stored.file) localStorage.setItem(referenceStorageKey(workspaceId), serializeStoredReference(stored));
    else localStorage.removeItem(referenceStorageKey(workspaceId));
  } catch {
    // localStorage unavailable or full: the file stays for this run
  }
}

interface CompareActions {
  file: ReferenceFile | null;
  /** A comparison from the bar; null = none, the file included. */
  pick: (target: CompareTarget | null) => void;
  /** Make the kept file the baseline. */
  pickFile: () => void;
  loadFile: (file: ReferenceFile) => void;
  removeFile: () => void;
}

const Actions = createContext<CompareActions | null>(null);

function useCompareActions(): CompareActions {
  const api = useContext(Actions);
  if (!api) throw new Error('CompareControl outside ModernCompareProvider');
  return api;
}

/** Feeds the shared compare context from the filter and the kept file. Goes inside `ModernFilterProvider`, around the bar and the tabs. */
export function ModernCompareProvider({ children }: { children: ReactNode }) {
  const { filter, compareQuery: baseline, workspaceId, sessionType, setCompare, dropDeadCompare } = useModernFilter();
  const { checkpoints } = useWorkspace();
  // Same key as WorkspaceContext's list, which can't tell an empty list from one still loading
  const list = useQuery({ queryKey: ['checkpoints', workspaceId], queryFn: () => getCheckpoints(workspaceId) });
  const checkpointsState = list.isSuccess ? 'loaded' : list.isError ? 'failed' : 'loading';
  const [stored, setStored] = useState(() => readReference(workspaceId));
  const keep = useCallback((next: StoredReference) => {
    setStored(next);
    writeReference(workspaceId, next);
  }, [workspaceId]);

  const target = filter.compare ?? null;
  const dead = checkpointsState === 'loaded' && isDeadCheckpoint(filter.compare, checkpoints);
  useEffect(() => {
    if (!dead) return;
    // the app's fix, not a step: Back must not land on it again
    dropDeadCompare();
    toast.info(t('The checkpoint of this comparison is gone, so the comparison was cleared.'));
  }, [dead, dropDeadCompare]);

  const state = useMemo<CompareState | null>(() => {
    if (target) {
      return {
        target, baseline, reference: null,
        source: compareSource(target, baseline, checkpoints),
        block: compareBlock(filter, target, baseline, { checkpoints: checkpointsState, session: sessionType }),
      };
    }
    if (!stored.active || !stored.file) return null;
    const { file } = stored;
    return { target: null, baseline: null, reference: file, source: referenceSource(file), block: referenceBlock(file, sessionType) };
  }, [target, baseline, checkpoints, filter, checkpointsState, stored, sessionType]);

  const actions = useMemo<CompareActions>(() => ({
    file: stored.file,
    pick: (next) => {
      setCompare(next);
      if (stored.active) keep({ ...stored, active: false });
    },
    pickFile: () => {
      setCompare(null);
      keep({ ...stored, active: true });
    },
    loadFile: (file) => {
      setCompare(null);
      keep({ file, active: true });
    },
    removeFile: () => keep(NO_REFERENCE),
  }), [stored, keep, setCompare]);

  return (
    <Actions.Provider value={actions}>
      <CompareContext.Provider value={state}>{children}</CompareContext.Provider>
    </Actions.Provider>
  );
}

function OptionText({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="flex min-w-0 flex-col whitespace-normal">
      <span>{label}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </span>
  );
}

function Mark({ on }: { on: boolean }) {
  return <Check className={cn('mt-0.5 shrink-0', !on && 'invisible')} aria-hidden />;
}

function OptionItem({ option, selected, onSelect }: { option: CompareOption; selected: boolean; onSelect: () => void }) {
  return (
    <DropdownMenuItem className="items-start" disabled={option.disabled !== null} onSelect={onSelect}>
      <Mark on={selected} />
      <OptionText label={option.label} hint={option.disabled ?? option.hint} />
    </DropdownMenuItem>
  );
}

function PeriodDialog({ open, onOpenChange, initial, onPick }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: DatePeriod;
  onPick: (target: CompareTarget) => void;
}) {
  const [noStart, setNoStart] = useState(false);
  const apply = (period: DatePeriod) => {
    const target = periodTarget(stepOfPeriod(period));
    setNoStart(target === null);
    if (target) onPick(target);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Compare with a period')}</DialogTitle>
          <DialogDescription>{t('The same situation in these dates.')}</DialogDescription>
        </DialogHeader>
        {open && <DatePeriodPopoverBody initial={initial} onApply={apply} />}
        {noStart && <p role="alert" className="text-sm text-muted-foreground">{t('Pick a period with a start date: All Time is no period to compare with.')}</p>}
      </DialogContent>
    </Dialog>
  );
}

function downloadReference(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = REFERENCE_FILE_NAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Saves the numbers of the filter's scope: the matrix and both spot trees. */
function SaveReferenceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { query, matrixChain, workspaceId, sessionType } = useModernFilter();
  const client = useQueryClient();
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const params: GeneralFilterParams = { workspace_id: workspaceId, ...targetOf(query) };
      const chain = stripUiFields(matrixChain, false);
      if (chain.length > 0) params.chain = chain;
      const [general, ...trees] = await Promise.all([
        client.fetchQuery({ queryKey: generalQueryKey(params), queryFn: ({ signal }) => getGeneral(params, signal), staleTime: Infinity, ...HEAVY_QUERY }),
        getSpotTree({ ...query, chain: plainChain(query.chain), view: 'start', field: false }),
        getSpotTree({ ...query, chain: plainChain(query.chain), view: 'pot', field: false }),
      ]);
      const text = serializeReference(buildReference({
        label, session_type: sessionType, created_on: localDay(new Date()), hands: general.hands, cells: general.cells, trees,
      }));
      if (general.mock || !parseReference(text)) {
        toast.error(t('Nothing to save: these hands give no number with a band.'));
        return;
      }
      downloadReference(text);
      onOpenChange(false);
    } catch (e) {
      toast.error(t('Could not save the file. {error}', { error: e instanceof Error ? e.message : '' }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Save as a reference file')}</DialogTitle>
          <DialogDescription>
            {t("Numbers only, for the filter's scope: no hands, no player names, no filter. Whoever loads it sees this name as the source of every number.")}
          </DialogDescription>
        </DialogHeader>
        <Input
          aria-label={t('Name of the reference')}
          placeholder={t('Name, for example: 2025 database')}
          maxLength={REFERENCE_LIMITS.MAX_LABEL}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button size="sm" disabled={saving || label.trim() === ''} onClick={() => void save()}>{saving ? t('Saving…') : t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Whether regulars pass their gate. Only asked once the menu is open: it is a request on the whole scope. */
function useRegularsGate(enabled: boolean): RegularsGate {
  const { query, sessionType } = useModernFilter();
  const cash = sessionType !== 'tournament';
  const body = useMemo<SpotTreeQuery>(() => ({ ...query, chain: plainChain(query.chain), dims: [], field: false, norm: {} }), [query]);
  const tree = useQuery({
    queryKey: queryKeys.focus('regulars-gate', body),
    queryFn: ({ signal }) => getSpotTree(body, signal),
    enabled: enabled && cash,
    ...HEAVY_QUERY,
  });
  if (!cash) return REGULARS_TOURNAMENT;
  if (tree.isError) return { open: false, reason: t('Could not check for regulars. {error}', { error: tree.error.message }) };
  return tree.data ? regularsGate(tree.data) : { open: false, reason: t('Checking for regulars…') };
}

export default function CompareControl() {
  const { filter, workspaceId, sessionType } = useModernFilter();
  const { checkpoints } = useWorkspace();
  const compare = useCompare();
  const { file, pick, pickFile, loadFile, removeFile } = useCompareActions();
  const [menuOpen, setMenuOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const regulars = useRegularsGate(menuOpen);

  const current = filter.compare;
  const options = compareOptions({ filter, workspaceId, session: sessionType, checkpoints, regulars });
  const period: DatePeriod = current?.kind === 'period' ? { kind: 'range', from: current.from, to: current.to } : { kind: 'all' };
  const fileIsBaseline = compare?.reference != null;

  const choose = (option: CompareOption) => {
    if (option.id === 'period') setPeriodOpen(true);
    else if (option.id === 'player') setPlayerOpen(true);
    else if (option.id === 'previous_period' || option.id === 'regulars') pick({ kind: option.id });
  };

  const load = async (picked: File | undefined) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!picked) return;
    const parsed = parseReference(await picked.text());
    if (parsed) loadFile(parsed);
    else toast.error(t('This is not a reference file, or it holds no number with a band.'));
  };

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className={cn(CONTROL, 'min-w-0 max-w-60')} title={compare ? compare.block ?? compare.source.hint : undefined}>
            <GitCompareArrows className="text-muted-foreground" aria-hidden />
            <span className={cn('truncate', compare?.block && 'text-muted-foreground')}>{compare ? t('vs {name}', { name: compare.source.name }) : t('Compare')}</span>
            <ChevronDown className="text-muted-foreground" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          {compare?.block && <p className="px-2 py-1 text-xs text-muted-foreground">{compare.block}</p>}
          <DropdownMenuLabel>{t('Own past')}</DropdownMenuLabel>
          {options.map((option, i) => (
            <div key={option.id}>
              {i > 0 && options[i - 1].group !== option.group && <DropdownMenuSeparator />}
              {option.id === 'checkpoint' && option.disabled === null ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="items-start">
                    <Mark on={current?.kind === 'checkpoint'} />
                    <OptionText label={option.label} hint={option.hint} />
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {checkpoints.map((point) => (
                      <DropdownMenuItem key={point.id} onSelect={() => pick({ kind: 'checkpoint', id: point.id })}>
                        <Mark on={current?.kind === 'checkpoint' && current.id === point.id} />
                        {point.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : (
                <OptionItem option={option} selected={current?.kind === option.id} onSelect={() => choose(option)} />
              )}
            </div>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('Reference file')}</DropdownMenuLabel>
          {file && (
            <DropdownMenuItem className="items-start" disabled={referenceBlock(file, sessionType) !== null} onSelect={pickFile}>
              <Mark on={fileIsBaseline} />
              <OptionText label={referenceSource(file).name} hint={referenceBlock(file, sessionType) ?? referenceSource(file).hint} />
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => fileInput.current?.click()}>{t('Load a file…')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setSaveOpen(true)}>{t('Save these numbers as a file…')}</DropdownMenuItem>
          {file && <DropdownMenuItem onSelect={removeFile}>{t('Remove the file')}</DropdownMenuItem>}
          {compare && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => pick(null)}>{t('No comparison')}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" aria-label={t('Reference file')} onChange={(e) => void load(e.target.files?.[0])} />
      <PeriodDialog
        open={periodOpen}
        onOpenChange={setPeriodOpen}
        initial={period}
        onPick={(target) => {
          setPeriodOpen(false);
          pick(target);
        }}
      />
      <SaveReferenceDialog open={saveOpen} onOpenChange={setSaveOpen} />
      <PlayerDialog
        open={playerOpen}
        onOpenChange={setPlayerOpen}
        onSelect={(player) => {
          setPlayerOpen(false);
          pick({ kind: 'player', player });
        }}
        sessionType={sessionType}
        allowMultiple
      />
    </>
  );
}
