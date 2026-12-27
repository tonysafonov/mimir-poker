/**
 * Hand groups of a page's chain: what the player held, before the flop or at the decision, in words,
 * ordered by Action Profit with a line where it turns worse than folding. Groups under the sample
 * rule are hidden and counted. A group opens ten of its hands, by line rather than by loss.
 *
 * Reads POST /api/reports/split (the existing Preflop Hand Categories and Flop / Turn / River Hand
 * rows, so the numbers are those reports') and the hand list. Props only: it works in any layout.
 * Model and thresholds: lib/reports/hand-groups.ts.
 */
import { t } from '@/lib/i18n';
import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import HandDrawer from '@/components/hands/HandDrawer';
import { CardBoxPair } from '@/components/hands/CardDisplay';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { HandSummary } from '@/lib/api';
import { formatDateTime, formatHands, grouped, handCount, pct, plural, signedBb, toneClass, winningsTone } from '@/lib/format';
import { useStatAppearanceVersion } from '@/lib/format/use-appearance';
import { hvColor } from '@/lib/hv-color';
import { formatReportValue } from '@/lib/reports/format-value';
import {
  HAND_GROUP_LINES_READ, HAND_GROUP_LIST_SIZE, HAND_GROUP_MIN_HANDS, WORSE_THAN_FOLDING, WORSE_THAN_FOLDING_HINT, decisionSteps, groupHandsParams,
  groupSplitType, handGroups, handsByLine, type HandGroup, type HandGroupKind, type PostflopStreet,
} from '@/lib/reports/hand-groups';
import { handStrengthQuery, handsListQuery, splitQuery } from '@/lib/reports/queries';
import { stepLabel } from '@/lib/reports/steps';
import type { ReportQuery, SpotKind, Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';

const COLUMNS = 5;
const STREETS: readonly { street: PostflopStreet; label: string }[] = [
  { street: 'flop', label: t('Flop') }, { street: 'turn', label: t('Turn') }, { street: 'river', label: t('River') },
];

function GroupRow({ group, selected, showAp, onSelect }: { group: HandGroup; selected: boolean; showAp: boolean; onSelect: (key: string) => void }) {
  const ap = formatReportValue(group.ap_bbh, 'bbh', group.ap_sample);
  const ev = formatReportValue(group.ev_bb100, 'bb100', group.hands);
  return (
    <TableRow data-state={selected ? 'selected' : undefined} className="cursor-pointer" onClick={() => onSelect(group.key)}>
      <TableCell className="whitespace-normal">
        <button
          type="button"
          aria-pressed={selected}
          onClick={(e) => { e.stopPropagation(); onSelect(group.key); }}
          className="flex items-center gap-2 rounded-control text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {group.value_key !== null && (
            <span aria-hidden className="size-2 shrink-0 rounded-pill" style={{ background: hvColor(group.value_key) }} />
          )}
          <span className="text-cell text-foreground">{group.name}</span>
          {group.caption !== group.name && <span className="text-label text-muted-foreground">{group.caption}</span>}
        </button>
      </TableCell>
      <TableCell className="text-right">{formatHands(group.hands)}</TableCell>
      <TableCell className="text-right text-muted-foreground">{pct(group.share * 100, 1)}</TableCell>
      {showAp && <TableCell className={cn('text-right', group.ap_bbh !== null && toneClass(winningsTone(group.ap_bbh)))}>{ap}</TableCell>}
      <TableCell className={cn('text-right', group.ev_bb100 !== null && toneClass(winningsTone(group.ev_bb100)))}>{ev}</TableCell>
    </TableRow>
  );
}

function Divider() {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={COLUMNS} className="py-1">
        <div className="flex items-center gap-2" title={WORSE_THAN_FOLDING_HINT}>
          <span aria-hidden className="h-px flex-1 bg-money-neg" />
          <span className="text-label font-medium text-money-neg">{WORSE_THAN_FOLDING}</span>
          <span aria-hidden className="h-px flex-1 bg-money-neg" />
        </div>
      </TableCell>
    </TableRow>
  );
}

function HandRow({ hand, onOpen }: { hand: HandSummary; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2 px-3 py-1 text-left outline-none hover:bg-overlay-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <CardBoxPair card1={hand.card1} card2={hand.card2} />
        <span className="w-10 shrink-0 text-cell text-muted-foreground">{hand.position}</span>
        <span className="min-w-0 flex-1 truncate text-label text-muted-foreground">{formatDateTime(hand.played_at)}</span>
        <span className={cn('shrink-0 text-cell', toneClass(winningsTone(hand.won_bb)))}>{signedBb(hand.won_bb, 1)} bb</span>
      </button>
    </li>
  );
}

/** Ten hands of a group: every common line gets its turn, so reading them shows how the group was played. */
function GroupHands({ group, query, onOpenGroup, onClose }: {
  group: HandGroup;
  query: ReportQuery;
  onOpenGroup?: (step: Step) => void;
  onClose: () => void;
}) {
  const list = useQuery(handsListQuery(groupHandsParams(query, group.step)));
  const lines = useMemo(() => handsByLine(list.data?.hands ?? []), [list.data]);
  const shown = useMemo(() => lines.flatMap((l) => l.hands), [lines]);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex === null ? undefined : shown[openIndex];
  const step = (by: number) => setOpenIndex((i) => (i === null ? i : (i + by + shown.length) % shown.length));
  const total = list.data?.total ?? 0;

  return (
    <aside aria-label={t('Hands of {name}', { name: group.name })} className="flex w-96 shrink-0 flex-col self-start rounded-card border border-border bg-card">
      <div className="flex items-start gap-2 border-b border-border py-2 pr-1 pl-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-cell font-medium text-foreground">{group.name}</h3>
          <p className="text-label text-muted-foreground">
            {t('Up to {size} hands to read, by line', { size: HAND_GROUP_LIST_SIZE })}
            {total > HAND_GROUP_LINES_READ ? t(', from the latest {read} of {total}', { read: grouped(HAND_GROUP_LINES_READ), total: grouped(total) }) : ''}
          </p>
        </div>
        {onOpenGroup && (
          <Button variant="ghost" size="xs" title={t('Narrow the filter to this group')} onClick={() => onOpenGroup(group.step)}>{t('Open')}</Button>
        )}
        <Button variant="ghost" size="icon" className="size-6" aria-label={t('Close hands')} onClick={onClose}>
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      {list.isPending && (
        <div className="flex flex-col gap-1 p-3" aria-busy>
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-row-hand w-full" />)}
        </div>
      )}
      {list.isError && (
        <p role="alert" className="p-3 text-sm text-money-neg">
          {t("Couldn't load the hands")}{list.error instanceof Error ? `: ${list.error.message}` : ''}
        </p>
      )}
      {list.data && shown.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t('No hands to read.')}</p>}

      {lines.map((line) => (
        <section key={line.key} aria-label={line.label} className="border-b border-border-subtle py-1 last:border-b-0">
          <div className="flex items-baseline justify-between gap-2 px-3">
            <h4 className="min-w-0 truncate text-label font-medium text-foreground" title={line.label}>{line.label}</h4>
            <span className="shrink-0 text-2xs text-sample" title={t('Of the hands read')}>{handCount(line.count, grouped)}</span>
          </div>
          <ul>
            {line.hands.map((hand) => (
              <HandRow key={`${hand.id}:${hand.player_id ?? ''}`} hand={hand} onOpen={() => setOpenIndex(shown.indexOf(hand))} />
            ))}
          </ul>
        </section>
      ))}

      {open && (
        <HandDrawer
          handId={open.id}
          playerId={open.player_id ?? query.player_id}
          onClose={() => setOpenIndex(null)}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          evBb={open.all_in_ev_bb}
        />
      )}
    </aside>
  );
}

export default function HandGroupReport({ query, spotKind, outcomePicked = false, spotHands, onOpenGroup, onDecide }: {
  /** Full chain of the page. */
  query: ReportQuery;
  /**
   * The hands the shares are of, when the split's own total is wider (a chain ending on a choice:
   * the split counts the decision's hands, the groups the choice's). Absent: the split's total.
   */
  spotHands?: number;
  /** The page's category (`SpotResponse.kind`): a fold has nothing to set against folding. */
  spotKind: SpotKind | undefined;
  /**
   * The page's hands are picked by how the hand went later (a line of the spot map, lib/spots/card.ts
   * `isLineCard`): their loss against a preflop fold is biased by the outcome, so the "worse than
   * folding" line is left out and a caption says why. Not checked against Hand2Note: our own.
   */
  outcomePicked?: boolean;
  /** Narrow the page to a group. */
  onOpenGroup?: (step: Step) => void;
  /** Add one of the player's actions to a page that ends on what he faced. */
  onDecide?: (step: Step) => void;
}) {
  useStatAppearanceVersion(); // hand counts follow the Shorten Amounts setting
  const [kind, setKind] = useState<HandGroupKind>('preflop');
  const [pickedStreet, setPickedStreet] = useState<PostflopStreet | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // The made hand at the decision: the page's own street until another is picked
  const needsStreet = kind === 'made' && pickedStreet === null;
  const strength = useQuery({ ...handStrengthQuery(query), enabled: needsStreet });
  const street = pickedStreet ?? strength.data?.street ?? 'flop';
  const type = groupSplitType(kind, street);
  const split = useQuery({
    ...splitQuery(type, query),
    placeholderData: keepPreviousData,
    enabled: !needsStreet || !strength.isPending,
  });
  const data = split.data?.type === type ? split.data : undefined;

  const groups = useMemo(() => handGroups(data?.rows ?? [], spotKind, undefined, spotHands ?? data?.total_hands), [data, spotKind, spotHands]);
  const listed = [...groups.above, ...groups.below, ...groups.unrated];
  const selected = listed.find((g) => g.key === selectedKey) ?? null;
  const select = (key: string) => setSelectedKey((k) => (k === key ? null : key));
  const decisions = onDecide ? decisionSteps(query.chain, spotKind) : [];
  // No column of dashes: Action Profit is left out where no group has one, and on a line's hands
  // (picked by how the hand went later, so their profit against a fold is biased by the outcome)
  const showAp = !outcomePicked && groups.state !== 'none';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={kind}
          onValueChange={(v) => { if (v === 'preflop' || v === 'made') setKind(v); }}
          aria-label={t('Hand groups by')}
        >
          <ToggleGroupItem value="preflop" title={t('The hole cards, by the preflop groups')} className="px-3">{t('Preflop hands')}</ToggleGroupItem>
          <ToggleGroupItem value="made" title={t('What the hole cards made on a street')} className="px-3">{t('Made hands')}</ToggleGroupItem>
        </ToggleGroup>
        {kind === 'made' && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            value={street}
            onValueChange={(v) => { const s = STREETS.find((x) => x.street === v); if (s) setPickedStreet(s.street); }}
            aria-label={t('Street')}
          >
            {STREETS.map((s) => <ToggleGroupItem key={s.street} value={s.street} className="px-2.5">{s.label}</ToggleGroupItem>)}
          </ToggleGroup>
        )}
        <span className="text-xs text-muted-foreground">{t('Known hole cards only. Click a group for hands to read.')}</span>
      </div>

      {groups.state === 'none' && !outcomePicked && data && data.rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground">
          <span>
            {decisions.length > 0
              ? t('No Action Profit yet: this spot ends on what he faced. Pick what he did to see which groups did worse than folding.')
              : t('No Action Profit here: it needs a decision of the player in the filter, made on the street shown. The groups are by hands.')}
          </span>
          {decisions.map((step) => <Button key={stepLabel(step)} variant="outline" size="xs" onClick={() => onDecide?.(step)}>{stepLabel(step)}</Button>)}
        </div>
      )}
      {groups.state === 'fold' && (
        <p className="px-1 text-xs text-muted-foreground">{t('The decision here is the fold itself, so there is nothing to set against folding.')}</p>
      )}

      <div className="flex min-h-0 gap-4">
        <div className="min-w-0 flex-1">
          {split.isError ? (
            <p role="alert" className="px-1 text-sm text-money-neg">{t("Couldn't load the hand groups.")} {split.error.message}</p>
          ) : !data ? (
            <div className="flex flex-col gap-1" aria-busy>
              {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-row-report w-full" />)}
            </div>
          ) : data.rows.length === 0 ? (
            <p className="rounded-card border border-dashed border-border px-6 py-gutter text-center text-sm text-muted-foreground">
              {t('No hand with known hole cards fits a group here.')}
            </p>
          ) : (
            <div className={cn('flex flex-col gap-1', split.isPlaceholderData && 'opacity-60')}>
              {listed.length > 0 && (
                <div className="rounded-card border border-border bg-card">
                  <Table aria-label={t('Hand groups')}>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>{t('Group')}</TableHead>
                        <TableHead className="text-right">{t('Hands')}</TableHead>
                        <TableHead className="text-right" title={t('Of the {hands} in this spot', { hands: handCount(groups.share_base, grouped) })}>{t('Share')}</TableHead>
                        {showAp && <TableHead className="text-right" title={t('Action Profit: the decision against folding at that point')}>Action Profit, bb/hand</TableHead>}
                        <TableHead className="text-right" title={t('All-in adjusted win rate of the group')}>EV bb/100</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {groups.above.map((g) => <GroupRow key={g.key} group={g} selected={g === selected} showAp={showAp} onSelect={select} />)}
                      {groups.below.length > 0 && showAp && <Divider />}
                      {groups.below.map((g) => <GroupRow key={g.key} group={g} selected={g === selected} showAp={showAp} onSelect={select} />)}
                      {groups.unrated.map((g) => <GroupRow key={g.key} group={g} selected={g === selected} showAp={showAp} onSelect={select} />)}
                    </TableBody>
                  </Table>
                </div>
              )}
              {outcomePicked ? (
                <p className="px-1 text-xs text-muted-foreground">
                  {t('No Action Profit and no “worse than folding” line here: these hands are picked by how the hand went later, so their loss against a preflop fold is biased by the outcome.')}
                </p>
              ) : groups.state === 'rated' && listed.length > 0 && groups.below.length === 0 && (
                <p className="px-1 text-xs text-muted-foreground">{t('No group here did worse than folding.')}</p>
              )}
              {groups.outside > 0 && (
                <p className="px-1 text-xs text-muted-foreground">
                  {t('{hands} of {total} are outside these groups.', {
                    hands: grouped(groups.outside), total: handCount(groups.share_base, grouped),
                  })}
                </p>
              )}
              {groups.hidden.groups > 0 && (
                <p className="px-1 text-xs text-muted-foreground">
                  {t('{groups} {groupWord} under {min} {handWord} left out ({hands}): too few to read.', {
                    groups: grouped(groups.hidden.groups), groupWord: plural(groups.hidden.groups, 'group'),
                    min: grouped(HAND_GROUP_MIN_HANDS), handWord: plural(HAND_GROUP_MIN_HANDS, 'hand'),
                    hands: handCount(groups.hidden.hands, grouped),
                  })}
                </p>
              )}
            </div>
          )}
        </div>
        {selected && (
          <GroupHands key={selected.key} group={selected} query={query} onOpenGroup={onOpenGroup} onClose={() => setSelectedKey(null)} />
        )}
      </div>
    </div>
  );
}
