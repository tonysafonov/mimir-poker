/**
 * A reference file: numbers of a stat set and of the spot trees, saved from one database and loaded
 * as a baseline in another (a friend's, the user's own old one). Versioned JSON like
 * lib/reports/filter-file.ts; a bad file is null, and a bad entry is dropped with the rest kept.
 *
 * Numbers only: no hands, no player names, no filter. `buildReference` copies named fields and
 * nothing else, and `parseReference` keeps only those, so a hand-edited file can't carry more. The
 * label is what the user typed.
 *
 * Every entry has a band (`low`, `high`), because a reference is a range, never one number:
 * `value` may be null in a file written by hand, a corridor with no point in it. An entry without
 * a band is dropped.
 *
 * Mimir Poker's own format. Not checked against Hand2Note: chosen. Pure; tests in
 * tests/reference-file.test.ts.
 */
import { t } from '@/lib/i18n';
import { GENERAL_CELLS } from '@/lib/h2n-layout';
import type { H2NCellInput } from '@/lib/format';
import type { SpotDim, SpotNode, SpotView } from '@/lib/focus/types';
import { cellRate, referenceSource, wilsonBand, type CompareCell } from '@/lib/modern/compare';
import type { SessionType } from '@/lib/players/types';
import { parseSessionType } from '@/lib/session-type';
import type { SpotRowCompare } from '@/lib/spots/row';

export const REFERENCE_FILE_VERSION = 1;
export const REFERENCE_FILE_KIND = 'mimir-reference';
/** Names no one: the label is inside the file. */
export const REFERENCE_FILE_NAME = 'reference.json';

/**
 * Limits of a file. Not checked against Hand2Note: chosen: a tree has a few hundred nodes, and a
 * loaded file is kept in localStorage, so anything far bigger is not one of ours.
 */
export const REFERENCE_LIMITS = { MAX_BYTES: 2_000_000, MAX_LABEL: 80, MAX_TREES: 4, MAX_NODES: 5000, MAX_ID: 200 } as const;

export interface ReferenceStat {
  value: number | null;
  low: number;
  high: number;
  sample: number | null;
}

/** One spot: EV bb/100 and its interval, `SpotNode.id` being the key. */
export interface ReferenceNode {
  value: number | null;
  low: number;
  high: number;
  hands: number | null;
}

/** Node ids depend on the view and the dims, so a tree only joins with a tree of the same pair. */
export interface ReferenceTree {
  view: SpotView;
  dims: SpotDim[];
  nodes: Record<string, ReferenceNode>;
}

export interface ReferenceFile {
  version: typeof REFERENCE_FILE_VERSION;
  kind: typeof REFERENCE_FILE_KIND;
  label: string;
  session_type: SessionType;
  /** YYYY-MM-DD; null = not said. */
  created_on: string | null;
  /** Hands behind the numbers; null = not said. */
  hands: number | null;
  /** By General cell id. */
  stats: Record<string, ReferenceStat>;
  trees: ReferenceTree[];
}

/** Two decimals are all a band can say, and they keep the file small. */
const round2 = (v: number) => Math.round(v * 100) / 100;

export interface ReferenceSource {
  label: string;
  session_type: SessionType;
  created_on: string;
  hands: number;
  cells: Readonly<Record<string, H2NCellInput>>;
  trees: readonly { view: SpotView; dims: SpotDim[]; nodes: readonly SpotNode[] }[];
}

/** The numbers of a screen as a file. Frequencies and spots without a sample have no band and stay out. */
export function buildReference({ label, session_type: sessionType, created_on: createdOn, hands, cells, trees }: ReferenceSource): ReferenceFile {
  const stats: Record<string, ReferenceStat> = {};
  for (const id of Object.keys(cells)) {
    const rate = cellRate(id, cells[id]);
    const band = rate?.value != null && rate.sample ? wilsonBand(rate.value, rate.sample) : null;
    if (rate?.value != null && band) stats[id] = { value: round2(rate.value), low: round2(band[0]), high: round2(band[1]), sample: rate.sample };
  }
  return {
    version: REFERENCE_FILE_VERSION,
    kind: REFERENCE_FILE_KIND,
    label: label.trim().slice(0, REFERENCE_LIMITS.MAX_LABEL),
    session_type: sessionType,
    created_on: createdOn,
    hands,
    stats,
    trees: trees.map(({ view, dims, nodes }) => ({
      view,
      dims: [...dims],
      nodes: Object.fromEntries(nodes.flatMap((n): [string, ReferenceNode][] => (
        n.ev_ci === null ? [] : [[n.id, { value: n.ev_bb100 === null ? null : round2(n.ev_bb100), low: round2(n.ev_ci[0]), high: round2(n.ev_ci[1]), hands: n.hands }]]
      ))),
    })),
  };
}

export function serializeReference(file: ReferenceFile): string {
  return JSON.stringify(file);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const count = (v: unknown): number | null => (finite(v) && v >= 0 && Number.isInteger(v) ? v : null);

/** A band and the value inside it; null when it is not one. */
function parseBand(v: Record<string, unknown>): { value: number | null; low: number; high: number } | null {
  const { value, low, high } = v;
  if (!finite(low) || !finite(high) || low > high) return null;
  if (value === null || value === undefined) return { value: null, low, high };
  return finite(value) && value >= low && value <= high ? { value, low, high } : null;
}

function parseStats(raw: unknown): Record<string, ReferenceStat> {
  if (!isObject(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([id, v]): [string, ReferenceStat][] => {
    const meta = Object.hasOwn(GENERAL_CELLS, id) ? GENERAL_CELLS[id] : undefined;
    const band = isObject(v) ? parseBand(v) : null;
    if (!meta || meta.units === 'count' || !band) return [];
    if (meta.units === 'percent' && (band.low < 0 || band.high > 100)) return [];
    return [[id, { ...band, sample: count((v as Record<string, unknown>).sample) }]];
  }));
}

const NODE_ID = /^[\w+.\-/ ]+$/;
const SPOT_VIEWS: readonly unknown[] = ['start', 'pot'] satisfies SpotView[];
const SPOT_DIMS: readonly unknown[] = ['pos', 'raiser', 'stack', 'vs', 'role', 'place', 'pair'] satisfies SpotDim[];

function parseTree(raw: unknown): ReferenceTree | null {
  if (!isObject(raw) || !SPOT_VIEWS.includes(raw.view) || !Array.isArray(raw.dims) || !isObject(raw.nodes)) return null;
  if (!raw.dims.every((d) => SPOT_DIMS.includes(d))) return null;
  const entries = Object.entries(raw.nodes);
  if (entries.length > REFERENCE_LIMITS.MAX_NODES) return null;
  const nodes = Object.fromEntries(entries.flatMap(([id, v]): [string, ReferenceNode][] => {
    const band = isObject(v) ? parseBand(v) : null;
    if (!band || id.length > REFERENCE_LIMITS.MAX_ID || !NODE_ID.test(id) || id === '__proto__') return [];
    return [[id, { ...band, hands: count((v as Record<string, unknown>).hands) }]];
  }));
  return { view: raw.view as SpotView, dims: raw.dims as SpotDim[], nodes };
}

/** The file's numbers, anything else left behind; null when it is not a reference file or holds no number. */
export function parseReference(text: string): ReferenceFile | null {
  if (text.length > REFERENCE_LIMITS.MAX_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.version !== REFERENCE_FILE_VERSION || raw.kind !== REFERENCE_FILE_KIND) return null;
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, REFERENCE_LIMITS.MAX_LABEL) : '';
  const session = parseSessionType(raw.session_type);
  if (!label || !session) return null;
  const list = Array.isArray(raw.trees) ? raw.trees.slice(0, REFERENCE_LIMITS.MAX_TREES) : [];
  const trees = list.map(parseTree).filter((t): t is ReferenceTree => t !== null && Object.keys(t.nodes).length > 0);
  const stats = parseStats(raw.stats);
  if (Object.keys(stats).length === 0 && trees.length === 0) return null;
  const createdOn = typeof raw.created_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.created_on) ? raw.created_on : null;
  return { version: REFERENCE_FILE_VERSION, kind: REFERENCE_FILE_KIND, label, session_type: session, created_on: createdOn, hands: count(raw.hands), stats, trees };
}

// ── As a baseline ─────────────────────────────────────────────────────────────────────────

/** Why a file can't be read against the screen: cash and tournament numbers don't compare. Null = it can. */
export function referenceBlock(file: Pick<ReferenceFile, 'session_type'>, session: SessionType): string | null {
  const word = (s: SessionType) => (s === 'cash' ? t('cash') : t('tournament'));
  return file.session_type === session ? null : t('This file holds {file} numbers and the screen shows {screen}.', { file: word(file.session_type), screen: word(session) });
}

/** The file's stats as the matrix's second line. A file has no direction of change: it is not the own past. */
export function referenceCompareCells(file: ReferenceFile): Record<string, CompareCell> {
  const cells: Record<string, CompareCell> = {};
  for (const [id, s] of Object.entries(file.stats)) {
    cells[id] = { units: GENERAL_CELLS[id].units === 'bb100' ? 'bb100' : 'percent', value: s.value, band: [s.low, s.high], sample: s.sample, change: null };
  }
  return cells;
}

const sameDims = (a: readonly SpotDim[], b: readonly SpotDim[]) => a.length === b.length && a.every((d, i) => d === b[i]);

/**
 * The second number of a spot row from the file (lib/spots/row.ts). `view` and `dims` are the
 * response's; a file saved on other dims has other ids, and such a row shows no number, not a wrong one.
 */
export function referenceNodeCompare(file: ReferenceFile, view: SpotView, dims: readonly SpotDim[], id: string): SpotRowCompare {
  const tree = file.trees.find((t) => t.view === view && sameDims(t.dims, dims));
  const node = tree && Object.hasOwn(tree.nodes, id) ? tree.nodes[id] : undefined;
  const { name, hint } = referenceSource(file);
  return { source: name, hint, value: node?.value ?? null, ci: node ? [node.low, node.high] : null, hands: node?.hands ?? null, change: null };
}

// ── The loaded file ───────────────────────────────────────────────────────────────────────

/** The file a workspace has loaded and whether it is the baseline now; numbers stay out of the filter and of `?f=` links. */
export interface StoredReference {
  file: ReferenceFile | null;
  active: boolean;
}

export const NO_REFERENCE: StoredReference = { file: null, active: false };

export function referenceStorageKey(workspaceId: number): string {
  return `ohm.modern.reference.${workspaceId}`;
}

export function serializeStoredReference(stored: StoredReference): string {
  return JSON.stringify({ active: stored.active, file: stored.file && serializeReference(stored.file) });
}

export function parseStoredReference(raw: string | null | undefined): StoredReference {
  if (!raw) return NO_REFERENCE;
  try {
    const v = JSON.parse(raw) as { active?: unknown; file?: unknown };
    const file = typeof v.file === 'string' ? parseReference(v.file) : null;
    return file ? { file, active: v.active === true } : NO_REFERENCE;
  } catch {
    return NO_REFERENCE;
  }
}
