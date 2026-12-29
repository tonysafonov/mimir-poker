/** Public summaries and the desktop-only envelope that links them back to a study. */
export const P26 = ['bb_vs_steal.fold', 'bb_vs_steal.call', 'bb_vs_steal.reraise'];
export const ADDITIONAL = ['flop.cbet', 'field.bb_vs_steal.fold'];
export const TEMPLATE_KEY = 'mimir.study.template.v1';
export const CONNECTIONS_PATH = '/configuration#connections';

export type AsyncAction = () => Promise<void>;
type Window = { date_from: string; date_to: string };
export type Scope = { workspace_id: number; player_id: number; site_id: number; stakes: string; A: Window; B: Window };
export type LocalStudy = { scope: Scope; metric: string; revision: string };
type Rate = { hits: number; opps: number; pct: number | null; ci: number[] | null; share_pct: number | null };
type Cell = { ref: string; key: string; A: Rate; B: Rate; delta_pp: number | null };
type Report = { metric: string; rows: Cell[]; warnings: string[] };
type Study = {
  description: { demo: boolean; study: string; stat_version: number };
  reports: Report[];
  spots: { ref: string; saved: boolean | null }[];
  sessions: { period: string; number: number; hands: number }[];
};
export type Preview = { preview: string; revision: string; scope: Scope | Pick<Scope, 'workspace_id'>; database?: { name: string } | null; studies: Study[]; expires_at: number };
type Activity = { method: string; ref: string | null; status: string; time: number; count: number | null };
type CodexPermission = { name: string; workspace_id: number; sessions: number };
export type Status = { codex?: CodexPermission } & (
  { state: 'closed' } | { state: 'waiting'; code: string; expires_at: number; can_remember?: boolean }
  | ({ state: 'active'; activity: Activity[]; remembered?: boolean } & Preview)
);
export type Template = {
  template: { exercise?: { count: number; opener: 'BTN' | 'SB' } };
  metric: { metric: string };
};

export function config(command: string) {
  return JSON.stringify({ mcpServers: { mimir: { command, args: ['mcp'] } } }, null, 2);
}

export function review(preview: Preview, ref: string) {
  if (!('A' in preview.scope)) return null;
  for (const { reports } of preview.studies) {
    for (const { metric, rows } of reports) {
      const cell = rows.find(row => row.ref === ref);
      if (cell && P26.includes(metric)) {
        return { scope: preview.scope, revision: preview.revision, metric, key: cell.key, period: 'B', sample: 'opps' };
      }
    }
  }
  return null;
}

export function assignment(opener: string, count: number) {
  if (!['BTN', 'SB'].includes(opener) || !Number.isInteger(count) || count < 1 || count > 30) return null;
  return { kind: 'mimir-assignment', version: 1, spot: 'vs_open', position: 'BB', opener, count,
    question: `How would you respond to a larger open from ${opener}?` };
}

export async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/platform/v1/' + path, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('unavailable');
  const envelope = await response.json();
  if (!envelope.result) throw new Error(envelope.error?.code ?? 'unavailable');
  return envelope.result;
}

export async function stopAccess() {
  return request('stop', {});
}

export async function installTemplate(file: File): Promise<Template> {
  if (file.size > 16384) throw new Error('invalid_template');
  const validated = await request<Template>('validate-template', JSON.parse(await file.text()));
  localStorage.setItem(TEMPLATE_KEY, JSON.stringify(validated.template));
  return validated;
}

export async function installedTemplate(): Promise<Template | null> {
  const saved = localStorage.getItem(TEMPLATE_KEY);
  return saved ? request<Template>('validate-template', JSON.parse(saved)) : null;
}
