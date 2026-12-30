import type { DecisionRef, Journal } from '@/lib/training/study';
import type { Start } from '@/lib/training/api';
import type { SavedSpotsDoc } from '@/lib/spots/types';
import type { MarkBody, MarkState, TagDef } from '@/lib/marked/types';
import type { HandSummary } from '@/lib/api';
import type { PlayerNote, NoteInput } from '@/lib/opponents/types';

const read = window.fetch.bind(window);
const json = (data: unknown, status = 200) => Response.json(data, { status });
const localOnly = () => json({ detail: document.documentElement.lang === 'ru' ? 'Только в настольном приложении' : 'Desktop only' }, 403);

// Tab-private edits. Never send journal entries, user notes or local paths to the demo service.
let journal: Journal = { version: 1, revision: 0, exercises: [], attempts: [] };
let saved: SavedSpotsDoc = { spots: [] };
const notes = new Map<string, string>();
const marks = new Map<string, MarkState>();
let tags: TagDef[] = [];
let nextNote = 1;
let playerNotes: PlayerNote[] = [];

function markPayload() {
  return JSON.stringify([...marks.values()].map(m => ({
    hand: m.hand_id, player: m.player_id, tags: m.marked ? m.tags.map(t => t.id) : null,
  })));
}

async function start(input: Start & { revision: number }) {
  const { spot, position, opener } = input.exercise.assignment;
  const { workspace_id, player_id, site_id, stakes, A, B, period, queue } = input.exercise.scope;
  const verified = await read('/api/demo?route=/api/study/verify', {
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: { workspace_id, player_id, site_id, stakes, A, B }, period, spot, position, opener, queue }),
  });
  if (!verified.ok) return verified;
  const refs: DecisionRef[] = await verified.json();
  for (const decision of queue) {
    const ref = refs.find(r => r.hand_id === decision.hand_id && r.action_index === decision.action_index);
    if (!ref?.fingerprint) return json({}, 409);
    decision.fingerprint = ref.fingerprint;
  }
  if (input.revision !== journal.revision) return json({}, 409);
  const id = 1 + Math.max(0, ...saved.spots.map(s => s.id));
  const instance = crypto.randomUUID();
  const exercise = { ...input.exercise, spot_id: id, spot_instance_id: instance };
  saved.spots.push({
    id, instance_id: instance, name: input.spot_name, session_type: 'cash', steps: input.spot_steps,
    note: null, created_at: exercise.created_at, hand_ids: input.attach ? exercise.scope.queue.map(q => q.hand_id) : [],
    work: { status: 'active', target: input.target, started_at: exercise.created_at, checkpoint_id: null, target_date: null },
  });
  journal = { ...journal, revision: journal.revision + 1, exercises: [...journal.exercises, exercise] };
  return json(journal);
}

function overlay(row: HandSummary, player: number) {
  const mark = marks.get((row.player_id ?? player) + ':' + row.id);
  return { ...row, ...(mark && { marked: mark.marked, tags: mark.tags }),
    ...(notes.has(row.id) && { note: notes.get(row.id) }) };
}

const calculations = new Set([
  '/api/reports/spot', '/api/reports/split', '/api/reports/preflop-range', '/api/reports/hand-strength',
  '/api/reports/spot-tree', '/api/reports/spot-lines', '/api/tournaments/focus', '/api/money/months',
  '/api/study/v1/compare', '/api/study/v1/decisions', '/api/study/practice', '/api/study/draw',
]);

export async function live(url: URL, init?: RequestInit): Promise<Response> {
  const path = url.pathname;
  const method = init?.method?.toUpperCase() ?? 'GET';
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const player = Number(url.searchParams.get('player_id') || 1);
  const person = path.match(/^\/api\/names\/(\d+)\/notes$/);
  if (person) {
    const id = Number(person[1]);
    if (method === 'GET') return json({ player_id: id, notes: playerNotes.filter(n => n.player_id === id) });
    if (method === 'POST') {
      const input: NoteInput = body;
      const now = new Date().toISOString();
      const item = { id: nextNote++, player_id: id, text: input.text, legacy: false,
        created_at: now, updated_at: now, hand_id: input.hand_id ?? null, workspace_id: input.workspace_id ?? null };
      playerNotes.unshift(item);
      return json(item);
    }
  }
  const note = path.match(/^\/api\/names\/notes\/(\d+)$/);
  if (note) {
    const item = playerNotes.find(n => n.id === Number(note[1]));
    if (!item) return json({}, 404);
    if (method === 'DELETE') {
      playerNotes = playerNotes.filter(n => n !== item);
      return json({ ok: true });
    }
    if (method === 'PUT') {
      item.text = body.text;
      item.updated_at = new Date().toISOString();
      return json(item);
    }
  }
  if (path === '/api/tag-defs') {
    if (method === 'GET' && tags.length) return json(tags);
    if (method === 'POST') {
      if (!tags.length) await live(url);
      const tag = { id: Math.max(0, ...tags.map(t => t.id)) + 1, position: tags.length,
        color: body.color ?? 'tag-7', name: body.name ?? 'Tag' };
      tags.push(tag);
      return json(tag);
    }
  }
  if (path === '/api/auto-import/status') return json({ enabled: false, running: false, large_folders: [] });
  if (path === '/api/data-version') return json({ detail: 'Memory only' }, 404);
  if (path === '/api/spots/saved') {
    if (method === 'PUT') saved = body;
    return json(saved);
  }
  if (path === '/api/study/start' && method === 'POST') return start(body);
  if (path === '/api/study/journal') {
    if (method === 'PUT') {
      if (body.revision !== journal.revision) return json({}, 409);
      journal = { ...body, revision: journal.revision + 1 };
    }
    return json(journal);
  }
  const edit = path.match(/^\/api\/hands\/([^/]+)\/(note|mark)$/);
  if (edit && (method === 'PUT' || method === 'DELETE')) {
    const id = decodeURIComponent(edit[1]);
    if (edit[2] === 'note') {
      notes.set(id, method === 'DELETE' ? '' : body.note);
      return new Response(null, { status: 204 });
    }
    const data: MarkBody = body ?? {};
    if (data.tag_ids?.length && !tags.length) await live(new URL('/api/tag-defs', url));
    const mark = { hand_id: id, player_id: data.player_id ?? player, marked: method === 'PUT',
      tags: tags.filter(t => data.tag_ids?.includes(t.id)) };
    const key = mark.player_id + ':' + id;
    const previous = marks.get(key);
    marks.set(key, mark);
    if (marks.size > 100 || markPayload().length > 7000 || mark.tags.length > 20) {
      if (previous) marks.set(key, previous);
      else marks.delete(key);
      return json({ detail: 'Demo mark limit' }, 413);
    }
    return json(mark);
  }
  if (method !== 'GET' && !(method === 'POST' && calculations.has(path))) return localOnly();
  const query = new URLSearchParams({ route: decodeURIComponent(path) });
  url.searchParams.forEach((value, key) => query.append(key, value));
  const response = await read('/api/demo?' + query, {
    method, signal: init?.signal, credentials: 'omit',
    ...(method === 'POST' && { headers: { 'Content-Type': 'application/json' }, body: init?.body }),
    ...(marks.size > 0 && path.startsWith('/api/hands') && { headers: { 'X-Demo-Marks': markPayload() } }),
  });
  if (!response.ok) return response;
  if (path === '/api/tag-defs') {
    tags = await response.json();
    return json(tags);
  }
  if ((marks.size || notes.size) && /^\/api\/hands(\/[^/]+)?$/.test(path)) {
    const data = await response.json();
    if (path === '/api/hands') return json({ ...data, hands: data.hands.map((r: HandSummary) => overlay(r, player)) });
    if (data.id) return json(overlay(data, player));
    return json(data);
  }
  return response;
}
