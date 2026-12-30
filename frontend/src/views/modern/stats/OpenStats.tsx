import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronDown, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { calculation } from '@/lib/statistics/audit';
import { HEAVY_QUERY } from '@/lib/query-policy';
import { getCellAudit, type GeneralFilterParams } from '@/lib/api-general';
import { currentLocale, t } from '@/lib/i18n';
import { openStats } from '@/lib/open-stats/catalog';
import type { OpenStat } from '@/lib/open-stats/types';
import { rankTerms, searchTerms, statTokens } from '@/lib/open-stats/search';
import { normalize } from '@/lib/statistics/terms';
import { cn } from '@/lib/utils';
import StatAudit from './StatAudit';

const catalog = openStats(currentLocale());
const index = catalog.map(stat => ({ stat, terms: searchTerms(stat) }));

function StatPicker({ stat, onSelect }: { stat: OpenStat; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const matches = useMemo(() => {
    const q = normalize(search);
    if (!q) return catalog;
    const words = statTokens(search.slice(0, 240), true);
    return index.map(({ stat, terms }) => ({
      stat,
      score: stat.id === search || stat.slug === search ? -1 : rankTerms(terms, words),
    })).filter(item => Number.isFinite(item.score)).sort((a, b) => a.score - b.score).map(item => item.stat);
  }, [search]);
  const select = (id: string) => {
    setOpen(false);
    onSelect(id);
  };
  const at = catalog.indexOf(stat);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={v => { setOpen(v); setSearch(''); }}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="min-w-0 shrink" title={stat.title}>
            <span className="truncate">{stat.title}</span><ChevronDown aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex max-h-[min(65vh,var(--radix-popover-content-available-height))] w-96 flex-col gap-2 p-2" aria-label={t('Open Stats')}>
          <Input placeholder={t('Find a stat')} aria-label={t('Find a stat')} value={search} onChange={e => setSearch(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && matches[0]) select(matches[0].id); }} />
          <div className="min-h-0 overflow-y-auto">
            {!matches.length && <p role="status" className="p-2 text-xs text-muted-foreground">{t('No stat with that name')}</p>}
            {matches.map(s => (
              <button key={s.id} type="button" aria-current={s.id === stat.id}
                className="flex min-h-row-menu w-full items-center justify-between gap-3 rounded-control px-2 py-1 text-left text-cell hover:bg-overlay-hover focus-visible:bg-overlay-focus aria-[current=true]:bg-selection"
                onClick={() => select(s.id)}>
                <span>{s.title}</span><span className="shrink-0 text-label text-muted-foreground">{s.group}</span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Button size="icon-sm" variant="ghost" aria-label={t('Previous stat')} disabled={at === 0} onClick={() => onSelect(catalog[at - 1].id)}>
        <ChevronLeft aria-hidden />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label={t('Next stat')} disabled={at === catalog.length - 1} onClick={() => onSelect(catalog[at + 1].id)}>
        <ChevronRight aria-hidden />
      </Button>
    </div>
  );
}

/** Opt in before running the second calculation. Both use the same matrix selection. */
function CompareRule({ other, params, onSelect }: { other: OpenStat; params: GeneralFilterParams; onSelect: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const selection = { group: 'all' } as const;
  const { data, isError, refetch } = useQuery({
    queryKey: ['general', 'audit', other.id, params, selection, 0],
    queryFn: ({ signal }) => getCellAudit(other.id, params, selection, 0, signal),
    ...HEAVY_QUERY,
    enabled: expanded,
  });
  const value = data && calculation(data);
  return (
    <details className="mb-3 rounded-control border border-border-subtle p-2 text-cell" onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary className="cursor-pointer text-primary">{t('Compare counting rules')}</summary>
      {expanded && <div className="mt-2 space-y-1">
        <strong>{other.title}</strong>
        {isError ? <Button size="sm" variant="outline" onClick={() => void refetch()}>{t('Retry')}</Button>
          : value ? <p className="font-medium text-highlight">{value.equation} · {value.precise ?? value.result}</p>
            : <p role="status">{t('Loading statistics…')}</p>}
        <p>{other.denominator}</p>
        <button type="button" className="text-primary hover:underline" onClick={() => onSelect(other.id)}>{t('Inspect these hands')}</button>
      </div>}
    </details>
  );
}

function Examples({ stat }: { stat: OpenStat }) {
  return (
    <div className="space-y-3 text-cell">
      {stat.examples.map((example, i) => (
        <div key={i} className="space-y-1 border-l-2 border-primary/60 pl-3">
          <p>{example.steps.join(' → ')}</p>
          <p className="text-muted-foreground">{example.explanation}</p>
        </div>
      ))}
    </div>
  );
}

/** The user can inspect the static catalog text before copying it. No hand,
 * player, current filter or connection settings are added or sent. */
function Verification({ stat, expanded = false }: { stat: OpenStat; expanded?: boolean }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(stat.prompt);
      toast.success(t('Prompt copied'));
    } catch {
      toast.error(t('Could not copy'));
    }
  };
  const content = (
    <>
      <p className={cn('mb-2 rounded-control bg-surface-sunken p-2 select-text', expanded ? 'text-cell' : 'text-xs')}>{stat.prompt}</p>
      <Button size="sm" variant="outline" onClick={copy}><Copy aria-hidden />{t('Copy prompt')}</Button>
    </>
  );
  return expanded ? (
    <div className="mt-4 max-w-prose border-t border-border-subtle pt-4">
      <h3 className="mb-2 text-sm font-medium">{t('Verify with MCP')}</h3>
      {content}
    </div>
  ) : (
    <details>
      <summary className="mb-2 cursor-pointer text-primary">{t('Verify with MCP')}</summary>
      {content}
    </details>
  );
}

function Definition({ stat, onSelect, live }: { stat: OpenStat; onSelect: (id: string) => void; live: boolean }) {
  const related = stat.related.map(id => catalog.find(s => s.id === id));
  const shared = stat.denominator === stat.sample;
  const facts = [
    [t('Numerator'), stat.numerator],
    [shared ? t('Denominator and sample') : t('Denominator'), stat.denominator],
    [t('Sample'), shared ? '' : stat.sample],
  ].filter(([, text]) => text);
  return (
    <div className="space-y-3 text-cell">
      <p>{stat.description}</p>
      <p className="rounded-control bg-surface-sunken px-2 py-2 font-medium text-balance text-highlight">{stat.formula}</p>
      <dl className="space-y-2">
        {facts.map(([label, text]) => (
          <div key={label}>
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {stat.notes.map(note => <p key={note} className="text-muted-foreground">{note}</p>)}
      {live && stat.examples.length > 0 && (
        <details>
          <summary className="mb-2 cursor-pointer text-primary">{t('Worked examples')}</summary>
          <Examples stat={stat} />
        </details>
      )}
      {live && stat.prompt && <Verification stat={stat} />}
      {!!related.length && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">{t('Related stats')}</p>
          {related.map(s => s && <button type="button" key={s.id} className="block text-left text-primary hover:underline" onClick={() => onSelect(s.id)}>{s.title}</button>)}
        </div>
      )}
      <div className="space-y-1 border-t border-border-subtle pt-2 text-xs text-muted-foreground">
        <details>
          <summary className="cursor-pointer">{[t('Stat version {n}', { n: stat.version }), ...stat.rules].join(' · ')}</summary>
          <p className="mt-1 font-mono wrap-anywhere select-text">{stat.id}</p>
          <p className="font-mono wrap-anywhere select-text">{stat.code}</p>
          <p className="font-mono wrap-anywhere select-text">{stat.test}</p>
        </details>
        <a href={`https://mimirpoker.com/${currentLocale() === 'ru' ? 'ru/' : ''}stats/${stat.slug}`} target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1 text-primary hover:underline">
          {t('Open on mimirpoker.com')}<ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      </div>
    </div>
  );
}

interface Props {
  id: string;
  params: GeneralFilterParams;
  playerName: string | null;
  availability: 'pending' | 'ready' | 'empty' | 'error';
  ignored: string[];
  onSelect: (id: string) => void;
  onClose: () => void;
}

export default function OpenStats({ id, params, playerName, availability, ignored, onSelect, onClose }: Props) {
  const stat = catalog.find(s => s.id === id) ?? catalog.find(s => s.slug === id);
  const other = stat?.compareId ? catalog.find(s => s.id === stat.compareId) : null;
  const live = !!stat?.auditId && availability === 'ready';
  return (
    <section aria-label={t('Open Stats')} className="-m-4 flex h-[calc(100%+2rem)] min-h-0 flex-col"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) onClose();
      }}>
      <div className="flex shrink-0 items-center gap-3 border-b border-border-subtle px-3 py-2">
        <Button autoFocus size="sm" variant="ghost" onClick={onClose}><ArrowLeft aria-hidden />{t('Matrix')}</Button>
        <h2 className="shrink-0 text-sm font-semibold text-highlight">{t('Open Stats')}</h2>
        {stat && <StatPicker stat={stat} onSelect={onSelect} />}
        {live && <span className="ml-auto max-w-48 truncate text-xs text-muted-foreground">{playerName}</span>}
      </div>
      {!stat ? <p className="p-4">{t('No stat with that name')}</p> : (
        <div key={stat.id} className="grid min-h-0 flex-1 grid-cols-[minmax(16rem,34%)_minmax(0,1fr)] overflow-hidden">
          <aside className="min-h-0 overflow-auto border-r border-border-subtle bg-card p-gutter">
            <p className="text-xs text-muted-foreground">{stat.group}</p>
            <h3 className="mb-2 text-lg font-semibold" aria-live="polite">{stat.section === 'reports' ? stat.rowTitle : stat.title}</h3>
            {stat.kind === 'reference' && live && (
              <p className="mb-2 text-xs text-sample">{t('Calculated for the current Stats sample.')}</p>
            )}
            {live && other && <CompareRule key={JSON.stringify(params)} other={other} params={params} onSelect={onSelect} />}
            <Definition stat={stat} onSelect={onSelect} live={live} />
          </aside>
          {live && stat.auditId ? (
            <StatAudit key={JSON.stringify(params)} auditId={stat.auditId} params={params} ignored={ignored} />
          ) : (
            <div className="min-h-0 space-y-3 overflow-auto p-gutter">
              {stat.auditId ? (
                <p role="status" className="text-cell text-muted-foreground">
                  {availability === 'pending' ? t('Loading statistics…') : availability === 'error' ? t('Could not load statistics.') : t('Select a sample with hands to see the calculation.')}
                </p>
              ) : (
                <p className="flex items-start gap-2 text-cell text-muted-foreground">
                  <BookOpen aria-hidden className="size-4 shrink-0 text-highlight" />
                  {t('Reference only. Open Stats cannot calculate this stat for your sample.')}
                </p>
              )}
              {stat.examples.length > 0 && (
                <>
                  <h3 className="text-sm font-medium">{t('Worked examples')}</h3>
                  <Examples stat={stat} />
                </>
              )}
              {stat.prompt && <Verification stat={stat} expanded />}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
