export const TEMPLATE_KEY = 'mimir.study.template.v1';
export const CONNECTIONS_PATH = '/configuration#connections';

export type SessionType = 'cash' | 'tournament';
export type Preview = {
  preview: string;
  scope: { workspace_id: number; session_type: SessionType };
  database: { name: string };
  expires_at: number;
};
type Activity = { method: 'connect' | 'describe' | 'query'; status: string; time: number };
export const CLIENTS = { codex: 'Codex', 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code' };
export type ClientId = keyof typeof CLIENTS;
export const clientIds = Object.keys(CLIENTS) as ClientId[];
type Permission = { name: string; workspace_id: number; session_type: SessionType; sessions: number };
export type Status = Partial<Record<ClientId, Permission>> & (
  { state: 'closed' } | { state: 'waiting'; code: string; expires_at: number; can_remember?: boolean }
  | ({ state: 'active'; activity: Activity[]; remembered?: boolean; client?: ClientId } & Preview)
);
export type Template = {
  template: { exercise?: { count: number; opener: 'BTN' | 'SB' } };
  metric: { metric: string };
};

export function config(command: string) {
  return JSON.stringify({ mcpServers: { mimir: { command, args: ['mcp'] } } }, null, 2);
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
