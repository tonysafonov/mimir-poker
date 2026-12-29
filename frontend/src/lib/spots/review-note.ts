/**
 * A review note as plain text: the spots being worked on, each with its target, before and since,
 * and hands, then what stays as it is. Text for the user's own notes or to send to someone, so
 * every number goes with its sample and the note draws no conclusion from it.
 *
 * Pure; tests in tests/saved-spots.test.ts. Mimir Poker's own feature: nothing here has a
 * Hand2Note counterpart.
 */
import { t } from '@/lib/i18n';
import type { HandSummary } from '@/lib/api';
import { formatLocalDate, grouped, handCount, signed } from '@/lib/format';
import { pillLabel } from '@/lib/modern/filter';
import { formatSpotValue } from '@/lib/reports/format';
import type { SpotNode } from '@/lib/focus/types';
import type { SpotResponse, SpotStat } from '@/lib/reports/types';
import { spotRowFromNode, spotRowView } from './row';
import { workFigures, workSample, type SpotHandList, type WorkMoment } from './saved';
import type { SavedSpot } from './types';

const SESSION_WORDS = { cash: t('Cash'), tournament: t('Tournament') } as const;
const STATUS_WORDS = { active: t('in progress'), done: t('done') } as const;

const INDENT = '   ';

export interface ReviewNoteSpot {
  spot: SavedSpot;
  /** Set when the spot has work. */
  moment: WorkMoment | null;
  before: SpotResponse | null;
  since: SpotResponse | null;
  hands: SpotHandList;
  /** Marked hands of the spot beyond those read into `hands`. */
  more_marked?: number;
}

export interface ReviewNote {
  date: Date;
  /** Who the numbers are about; null leaves the line out. */
  player: string | null;
  spots: readonly ReviewNoteSpot[];
  /** What stays as it is, one item each. */
  keep: readonly string[];
}

/** Keep items from a text box: one per line, blanks left out. */
export function keepItems(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** A spot of Focus's Keep list as a Keep item, its money with the interval and the sample. */
export function keepLine(node: SpotNode): string {
  const { ev, hands_exact: hands, sample_label: sample } = spotRowView(spotRowFromNode(node));
  return `${node.title}: ${ev.text} EV bb/100${ev.band ? ` (${ev.band})` : ''}, ${hands} (${sample})`;
}

/** "2026-10-27 23:05" of a stored local time. */
const clock = (at: string) => at.slice(0, 16).replace('T', ' ');

function sampleText(response: SpotResponse | null): string {
  if (!response) return t('not read');
  const sample = workSample(response);
  return `${handCount(sample.hands, grouped)} (${sample.label})`;
}

const statText = (stat: SpotStat | null) => (stat ? formatSpotValue(stat.value, stat.format, stat.sample, stat.currency) : '--');

function startLine(moment: WorkMoment): string {
  if (moment.checkpoint_name !== null) return t('Counted from: {at}, checkpoint "{name}"', { at: clock(moment.at), name: moment.checkpoint_name });
  return t('Counted from: {at}', { at: clock(moment.at) }) + (moment.checkpoint_lost ? ` ${t('(its checkpoint was deleted)')}` : '');
}

function targetLine(target: string | null, date: string | null): string[] {
  if (target === null && date === null) return [];
  return [t('Target: {target}', { target: [target, date && t('by {date}', { date })].filter(Boolean).join(', ') })];
}

function handLine({ id, played_at: playedAt, stakes, position, card1, card2, won_bb: won }: HandSummary): string {
  const cards = card1 && card2 ? `${card1}${card2}` : '--';
  return [id, clock(playedAt), stakes, position, cards, `${signed(won, 1)} bb`].join(' · ');
}

function handLines({ rows, missing }: SpotHandList, moreMarked: number): string[] {
  if (rows.length === 0 && missing === 0) return [];
  return [
    t('Hands:'),
    ...rows.map(({ hand }) => `${INDENT}${handLine(hand)}`),
    ...(missing > 0 ? [`${INDENT}${t('{hands} attached but not found for this player', { hands: handCount(missing, grouped) })}`] : []),
    ...(moreMarked > 0 ? [`${INDENT}${t('{hands} more marked in this spot, not listed here', { hands: handCount(moreMarked, grouped) })}`] : []),
  ];
}

function spotLines({ spot, moment, before, since, hands, more_marked: moreMarked = 0 }: ReviewNoteSpot, index: number): string[] {
  const { work } = spot;
  const status = work ? ` (${STATUS_WORDS[work.status]})` : '';
  const body = [
    [SESSION_WORDS[spot.session_type], ...spot.steps.map(pillLabel)].join(' · '),
    ...(work ? targetLine(work.target, work.target_date) : []),
    ...(moment ? [
      startLine(moment),
      t('Before: {before}. Since: {since}.', { before: sampleText(before), since: sampleText(since) }),
      ...workFigures(before, since).map((f) => t('{caption}: {before} before, {since} since', { caption: f.caption, before: statText(f.before), since: statText(f.since) })),
    ] : []),
    ...(spot.note ? [t('Note:'), ...spot.note.split('\n').map((line) => `${INDENT}${line}`)] : []),
    ...handLines(hands, moreMarked),
  ];
  return [`${index + 1}. ${spot.name}${status}`, ...body.map((line) => `${INDENT}${line}`)];
}

export function reviewNoteText({ date, player, spots, keep }: ReviewNote): string {
  const blocks = [
    [t('Review note, {date}', { date: formatLocalDate(date) }), ...(player ? [t('Player: {player}', { player })] : [])],
    ...(spots.length > 0 ? [[t('Spots')], ...spots.map(spotLines)] : []),
    ...(keep.length > 0 ? [[t('Keep'), ...keep.map((item) => `- ${item}`)]] : []),
  ];
  return `${blocks.map((lines) => lines.join('\n')).join('\n\n')}\n`;
}

export function reviewNoteFileName(date: Date): string {
  return `Review note ${formatLocalDate(date)}.txt`;
}
