/**
 * The name cell of a line level in the spot map and its lists (docs/specs/MODERN-UI.md "Spots" ›
 * "Lines"): the letters (yours in the foreground, the opponents' muted, `m` as a "3+" chip), the
 * outcome badge, the line in words, then its rate against the field, naming whose action it rates.
 * A group drawn as its one line shows the group's rate first. A street's first rows sit under a
 * section line of a list. Words and letters come from lib/spots/lines.ts, never
 * from a backend label. Props only. Not checked against Hand2Note: our own.
 */
import { t } from '@/lib/i18n';
import { Chip } from '@/components/ui/chip';
import { fieldView } from '@/lib/focus/lines';
import { FOCUS_MIN_DECISIONS } from '@/lib/focus/rank';
import type { LineRate, SpotNode } from '@/lib/focus/types';
import { nodeRates, thinRate } from '@/lib/spots/tree';
import { grouped } from '@/lib/format';
import {
  STREET_OF_DIM, isLineDim, lineEndWords, lineWords, multiwayWords, parseLine, rateWords, tokenLetter, type LineEnd,
} from '@/lib/spots/lines';
import type { SpotRowData } from '@/lib/spots/row';
import { cn } from '@/lib/utils';

/**
 * The letters of a key, yours over theirs: yours in the foreground and medium weight, theirs muted,
 * at the body's larger size so a line reads at a glance; null for a key without letters (A, none,
 * more, other).
 */
export function LineLetters({ lineKey, className }: { lineKey: string; className?: string }) {
  const line = parseLine(lineKey);
  if (!line || line.special) return null;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-base', className)}>
      {line.multiway && <Chip size="sm" title={multiwayWords()}>3+</Chip>}
      <span aria-hidden className="truncate tracking-wide">
        {line.tokens.map((token, i) => (
          <span key={i}>
            {i > 0 && <span className="px-px text-subtle-foreground">·</span>}
            <span className={token.you ? 'font-medium text-foreground' : 'text-muted-foreground'}>{tokenLetter(token)}</span>
          </span>
        ))}
        {line.prefix && <span className="text-subtle-foreground">…</span>}
      </span>
    </span>
  );
}

/** One rate as a line of text: thin ones in the lowest text level, the field's coverage as the hint. */
export function RateLine({ rate, lineKey, size = 'text-xs' }: { rate: LineRate; lineKey: string; size?: 'text-label' | 'text-xs' }) {
  const words = rateWords(rate, lineKey);
  const thin = thinRate(rate);
  const hint = [
    thin ? t('Under {n} chances: this rate can still move a lot.', { n: grouped(FOCUS_MIN_DECISIONS) }) : null,
    fieldView(rate.field)?.hint ?? null,
  ].filter(Boolean).join(' ');
  // Not `cn`: tailwind-merge reads the size and the colour tokens as one group and drops the size
  return (
    <div className={`truncate ${size} ${thin ? 'text-subtle-foreground' : 'text-muted-foreground'}`} title={hint || undefined}>
      {words.text}
      {thin && <span className="sr-only"> ({t('thin sample')})</span>}
    </div>
  );
}

export function OutcomeBadge({ end }: { end: LineEnd | null | undefined }) {
  if (!end) return null;
  return <Chip size="sm" className="text-muted-foreground">{lineEndWords(end)}</Chip>;
}

export default function LineCell({ node, row, end, drawnAsLine = false }: {
  /** The line or group drawn on the row. */
  node: SpotNode;
  /** The row's text (lib/spots/row.ts): the name of a key without letters, and the words. */
  row: Pick<SpotRowData, 'name' | 'plain'>;
  end?: LineEnd | null;
  /** A group drawn as its one line: its rate first. */
  drawnAsLine?: boolean;
}) {
  const street = isLineDim(node.dim) ? STREET_OF_DIM[node.dim] : 'flop';
  const lettered = parseLine(node.key)?.special === null;
  const words = lettered ? lineWords(node.key, street) : row.plain;
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-2">
        {lettered ? <LineLetters lineKey={node.key} /> : <span className="truncate text-sm text-foreground" title={row.name}>{row.name}</span>}
        <OutcomeBadge end={end} />
      </div>
      {words !== '' && <div className="text-sm text-muted-foreground">{words}</div>}
      {nodeRates(node, drawnAsLine).map((r, i) => <RateLine key={i} rate={r.rate} lineKey={r.key} />)}
    </div>
  );
}
