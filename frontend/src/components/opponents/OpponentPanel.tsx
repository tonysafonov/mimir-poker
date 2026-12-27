/**
 * The Field tab's Names panel (docs/specs/FIELD.md §14.3): one name. Its header comes from the name
 * card (GET /api/names/{id}/card, one read by id): name, room (a small icon with the tooltip when
 * the room's names don't last), type and cohort, three hand counts with distinct labels, first and
 * last seen, and what he won from you with its interval. Then, top to bottom: his class set by hand,
 * the dated notes, his numbers next to the field (§14.7), what he showed by size (§14.6), and the
 * buttons that put the name in the global filter or make him the reported player.
 *
 * States: a hero account (`is_hero`) has no Won from you, no Against you column and no Stats shortcut;
 * a name with no hands of the session type says so and shows no comparison or sizes;
 * without a classification row the type line says there are no cash hands to type him from; an id
 * the database no longer has says that, with Close. Rendered by NamesPart beside the list, or in a
 * Sheet on narrow windows (`PanelBody`).
 */
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChartColumn, ListFilter, Shuffle, UserRound, X } from 'lucide-react';
import PlayerNotes from '@/components/players/PlayerNotes';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isPlayerNotFound } from '@/lib/api-error';
import { fixed, formatMediumDate, grouped, handCount } from '@/lib/format';
import { bandPct } from '@/lib/opponents/strength';
import {
  HIS_NUMBERS_HINT, NO_TYPE_STATS, SAMPLE_HINT, SAMPLE_WORDS, UNSTABLE_NAME_HINT, cardTypeText, loadErrorWords, noHandsLine, opponentSample,
  classConfidence, opponentTarget, withOpponentStep, wonFromYou, type OpponentRow,
} from '@/lib/opponents/model';
import type { FieldParams, Frequency, NameCard } from '@/lib/opponents/types';
import { nameCardQuery } from '@/lib/players/notes-api';
import { roomName } from '@/lib/players/target';
import type { PlayerTarget, SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import MarkerPicker from './MarkerPicker';
import NameVsField from './NameVsField';
import SizeFingerprint from './SizeFingerprint';

export interface OpponentPanelProps {
  playerId: number;
  /** The list's row of the name (hands in this filter); null when the list doesn't show him. */
  row: OpponentRow | null;
  /** Whether the names list of this filter is loaded: without it a missing row says nothing about his hands here. */
  listLoaded?: boolean;
  workspaceId: number;
  sessionType: SessionType;
  /** The Stats tab's request for the rail's target: its scope steps scope "Next to the field". */
  fieldParams: FieldParams;
  /** The reg rule's `min_hands`; null while unknown. */
  minHands: number | null;
  /** Open the note editor in add mode (the URL's `note=add`). */
  addNote: boolean;
  /** Called once the add box opened for `addNote` (the frame then drops `note=add`). */
  onAddOpened?: () => void;
  onClose: () => void;
  onFilter: (step: Step) => void;
  onReport: (target: PlayerTarget) => void;
  onHisNumbers: (target: PlayerTarget) => void;
}

/** One fact of the header; `stacked`: the value has a second line or wraps (no truncation). */
function Fact({ label, title, stacked = false, children }: { label: string; title?: string; stacked?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3" title={title}>
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 text-right text-sm text-foreground tabular-nums', !stacked && 'truncate')}>{children}</dd>
    </div>
  );
}

function Block({ children }: { children: ReactNode }) {
  return (
    <>
      <Separator />
      {children}
    </>
  );
}

/** "24.1" with its interval in the tooltip; "--" without a sample. */
function freqText(f: Frequency | null): string {
  return f && f.pct !== null ? fixed(f.pct, 1) : '--';
}
function freqHint(label: string, f: Frequency | null): string | null {
  return f && f.pct !== null && f.ci ? `${label} ${fixed(f.pct, 1)}, ${t('95% interval {band}', { band: bandPct(f.ci) })}, ${t('{n} chances', { n: grouped(f.opps) })}` : null;
}

function Header({ card, row, listLoaded, session, minHands, onClose }: {
  card: NameCard;
  row: OpponentRow | null;
  listLoaded: boolean;
  session: SessionType;
  minHands: number | null;
  onClose: () => void;
}) {
  const room = card.site ? roomName(card.site) : null;
  const won = wonFromYou(card, session);
  const stats = card.stats;
  const vpipPfr = stats ? `${freqText(stats.vpip)} / ${freqText(stats.pfr)}` : null;
  const vpipPfrHint = stats ? [freqHint('VPIP', stats.vpip), freqHint('PFR', stats.pfr)].filter(Boolean).join('\n') : undefined;
  return (
    <>
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-medium" title={card.username}>{card.username}</h3>
          <p className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
            {room && <span className="shrink-0">{room}</span>}
            {card.unstable_name && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className="shrink-0 rounded-control text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label={UNSTABLE_NAME_HINT}>
                    <Shuffle className="size-3.5" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-72">{UNSTABLE_NAME_HINT}</TooltipContent>
              </Tooltip>
            )}
            {room && <span aria-hidden>·</span>}
            <span className="truncate" title={stats ? undefined : NO_TYPE_STATS}>{cardTypeText(card, minHands)}</span>
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={t('Close opponent')} onClick={onClose}><X aria-hidden /></Button>
      </header>
      <dl className="flex flex-col gap-1">
        <Fact
          label={t('Hands in this filter')}
          title={row ? SAMPLE_HINT : listLoaded ? t("Not in this filter's names list.") : t('Counted by the names list, which is not loaded for this filter (folded, or too many hands).')}
        >
          {row ? `${handCount(row.hands, grouped)} · ${SAMPLE_WORDS[opponentSample(row.hands)]}`
            : listLoaded ? t('none') : <span className="text-subtle-foreground">{t('not counted')}</span>}
        </Fact>
        <Fact label={t('Hands in this database')} title={session === 'tournament' ? t('His tournament hands in this database.') : t('His cash hands in this database.')}>
          {handCount(card.hands, grouped)}
        </Fact>
        <Fact stacked={!stats} label={t('Cash hands for VPIP / PFR')} title={t('VPIP, PFR and your custom rules use cash hands at all table sizes in this database.')}>
          {stats ? handCount(stats.hands, grouped) : <span className="text-subtle-foreground">{NO_TYPE_STATS}</span>}
        </Fact>
        {vpipPfr && <Fact label={t('VPIP / PFR, cash')} title={vpipPfrHint || undefined}>{vpipPfr}</Fact>}
        <Fact label={t('First seen')}>{formatMediumDate(card.first_seen)}</Fact>
        <Fact label={t('Last seen')}>{formatMediumDate(card.last_seen)}</Fact>
        {won && (
          <Fact stacked label={won.label} title={won.hint}>
            {won.text}
            {won.band && <span className="text-muted-foreground">{` ${won.band}`}</span>}
            <span className="block text-2xs text-subtle-foreground">{won.note}</span>
          </Fact>
        )}
      </dl>
    </>
  );
}

function PanelSkeleton({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex flex-col gap-2" aria-busy>
      <div className="flex items-start justify-between gap-2">
        <Skeleton className="h-5 w-40" />
        <Button variant="ghost" size="icon-sm" aria-label={t('Close opponent')} onClick={onClose}><X aria-hidden /></Button>
      </div>
      <Skeleton className="h-4 w-56" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

/** The panel's content (the frame of NamesPart puts it in an aside or a Sheet). */
export function PanelBody({ playerId, row, listLoaded = false, workspaceId, sessionType, fieldParams, minHands, addNote, onAddOpened, onClose, onFilter, onReport, onHisNumbers }: OpponentPanelProps) {
  const card = useQuery(nameCardQuery({ workspace_id: workspaceId, player_id: playerId, session_type: sessionType }));
  const data = card.data;
  const confidence = data && classConfidence(data);
  const target = data ? opponentTarget({ id: data.id, name: data.username }, data.site ?? '') : null;

  if (card.isError && isPlayerNotFound(card.error)) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">{t('This player is no longer in the database.')}</p>
        <Button variant="outline" size="sm" onClick={onClose}>{t('Close')}</Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {data ? <Header card={data} row={row} listLoaded={listLoaded} session={sessionType} minHands={minHands} onClose={onClose} />
        : card.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-muted-foreground">{loadErrorWords(card.error)}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => void card.refetch()}>{t('Try again')}</Button>
              <Button variant="ghost" size="sm" onClick={onClose}>{t('Close')}</Button>
            </div>
          </div>
        ) : <PanelSkeleton onClose={onClose} />}

      {data && (
        <Block>
          <section aria-label={t('Player class')} className="flex flex-col gap-1.5">
            <h4 className="text-sm font-medium">{t('Class')}</h4>
            <MarkerPicker playerId={data.id} colorTag={data.color_tag} marker={data.marker} markerSource={data.marker_source} />
            {confidence && data.six_max_hands != null && (
              <p className="text-xs text-muted-foreground" title={t('Based only on 6-max cash hands. Medium from 50, high from 100.')}>
                {confidence} · {handCount(data.six_max_hands, grouped)} (6-max)
              </p>
            )}
          </section>
        </Block>
      )}

      <Block>
        <PlayerNotes playerId={playerId} workspaceId={workspaceId} addMode={addNote} onAddOpened={onAddOpened} />
      </Block>

      {data && (data.hands === 0 ? (
        <Block>
          <p className="text-sm text-muted-foreground">{noHandsLine(sessionType)}</p>
        </Block>
      ) : (
        <>
          <Block>
            <NameVsField card={data} fieldParams={fieldParams} sessionType={sessionType} />
          </Block>
          <Block>
            <SizeFingerprint workspaceId={workspaceId} playerId={data.id} sessionType={sessionType} isHero={data.is_hero} />
          </Block>
        </>
      ))}

      {data && target && (
        <Block>
          <div className="flex flex-col gap-2">
            <Button variant="outline" size="sm" title={t('Your numbers, on every tab, in the hands this name was dealt in.')} onClick={() => onFilter(withOpponentStep({ id: data.id, name: data.username }))}>
              <ListFilter aria-hidden />{t('Filter to hands with this player')}
            </Button>
            <Button variant="outline" size="sm" title={t("This name's numbers, on every tab, within the filter.")} onClick={() => onReport(target)}>
              <UserRound aria-hidden />{t('Report on this player')}
            </Button>
            {!data.is_hero && (
              <Button variant="outline" size="sm" title={HIS_NUMBERS_HINT} onClick={() => onHisNumbers(target)}>
                <ChartColumn aria-hidden />{t('Open player stats')}
              </Button>
            )}
          </div>
        </Block>
      )}
    </div>
  );
}

/** The panel beside the list (wide windows). */
export default function OpponentPanel(props: OpponentPanelProps) {
  return (
    // The lit frame stays put: the content scrolls inside it. Narrower below 2xl, so the list keeps its columns
    <aside aria-label={props.row ? t('Opponent {name}', { name: props.row.name }) : t('Opponent')} className="brand-panel flex min-h-0 w-md shrink-0 flex-col 2xl:w-lg">
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <PanelBody {...props} />
      </div>
    </aside>
  );
}
