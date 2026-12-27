/**
 * The report player's accounts for Hand2Note's gear-menu alias actions:
 * "Edit Alias" when the report player is an alias, "Add Selected Player(s) To Alias" listing every
 * alias when any exists, "Create Alias From Selected Player(s)" always; they act on
 * the report player's accounts. Pure.
 *
 * Deliberate difference: Hand2Note lets one account sit in several aliases (adding players to an alias is a
 * plain union). Our `player_aliases` keeps one alias per account per workspace (UNIQUE(workspace_id,
 * player_id)), so an account already in another alias is left out and named to the user.
 */
import type { PlayerTarget } from './types';
import { t } from '@/lib/i18n';

export interface ReportPlayer {
  id: number;
  /** Known nickname ('' when only the id is known: a multi-select's players). */
  username: string;
}

/** The parts of an alias (GET /api/identities `Identity`) these rules read. */
export interface AliasMembership {
  id: number;
  display_name: string;
  aliases: readonly { workspace_id: number; player_id: number; username: string }[];
}

/**
 * The accounts of a report target: a player itself, a multi-select's players, an alias's players in
 * the workspace (from the alias list), the hero's account for `null` (none while it is unknown).
 */
export function reportPlayers(
  target: PlayerTarget | null,
  aliases: readonly AliasMembership[] | undefined,
  hero: { player_id?: number | null; username: string } | null | undefined,
  workspaceId: number,
): ReportPlayer[] {
  if (!target) return hero?.player_id != null ? [{ id: hero.player_id, username: hero.username }] : [];
  if (target.kind === 'player') return [{ id: target.id, username: target.username }];
  if (target.kind === 'players') return target.ids.map((id) => ({ id, username: '' }));
  const alias = aliases?.find((a) => a.id === target.id);
  return (alias?.aliases ?? [])
    .filter((m) => m.workspace_id === workspaceId)
    .map((m) => ({ id: m.player_id, username: m.username }));
}

/** The alias a target is (Edit Alias), else null; an unnamed multi-select is not a stored alias. */
export function editableAliasId(target: PlayerTarget | null): number | null {
  return target?.kind === 'alias' ? target.id : null;
}

/**
 * The alias each account of the workspace belongs to (`player_id` -> alias name), leaving out
 * `exceptAliasId` (the alias being edited): the accounts that can't join another alias.
 */
export function aliasOfAccount(
  aliases: readonly AliasMembership[] | undefined,
  workspaceId: number,
  exceptAliasId: number | null,
): Map<number, string> {
  const out = new Map<number, string>();
  for (const a of aliases ?? []) {
    if (a.id === exceptAliasId) continue;
    for (const m of a.aliases) if (m.workspace_id === workspaceId) out.set(m.player_id, a.display_name);
  }
  return out;
}

export interface AddToAliasPlan {
  /** Accounts to add. */
  add: ReportPlayer[];
  /** Already members of the alias (Hand2Note leaves them as they are). */
  already: ReportPlayer[];
  /** In another alias of this workspace: can't join (see the module note). */
  elsewhere: ReportPlayer[];
}

/** "Add Selected Player(s) To Alias": which of the report's accounts join alias `aliasId`. */
export function planAddToAlias(
  players: readonly ReportPlayer[],
  aliases: readonly AliasMembership[] | undefined,
  aliasId: number,
  workspaceId: number,
): AddToAliasPlan {
  const target = aliases?.find((a) => a.id === aliasId);
  const members = new Set((target?.aliases ?? []).filter((m) => m.workspace_id === workspaceId).map((m) => m.player_id));
  const taken = aliasOfAccount(aliases, workspaceId, aliasId);
  const plan: AddToAliasPlan = { add: [], already: [], elsewhere: [] };
  for (const p of players) {
    if (members.has(p.id)) plan.already.push(p);
    else if (taken.has(p.id)) plan.elsewhere.push(p);
    else plan.add.push(p);
  }
  return plan;
}

/** Toast text after adding players to an alias: how many joined, and why the rest did not. */
export function addToAliasSummary(alias: string, r: {
  added: number;
  already: number;
  /** Nicknames in another alias (planAddToAlias `elsewhere`). */
  elsewhere: readonly string[];
  /** Nicknames the server refused for another reason. */
  failed: readonly string[];
}): string {
  const parts = [r.added === 1 ? t('1 player added to {alias}', { alias }) : t('{n} players added to {alias}', { n: r.added, alias })];
  if (r.already > 0) parts.push(r.already === 1 ? t('1 already in it') : t('{n} already in it', { n: r.already }));
  if (r.elsewhere.length) parts.push(t('in another alias: {names}', { names: r.elsewhere.join(', ') }));
  if (r.failed.length) parts.push(t('not added: {names}', { names: r.failed.join(', ') }));
  return parts.join('; ');
}

/** An alias editor member (lib/config/logic `Member`): `aliasId` set when it is already stored. */
export interface AliasEditorMember {
  playerId: number;
  workspaceId: number;
  aliasId?: number;
}

export interface AliasSavePlan<T> {
  /** New members that join on save. */
  join: T[];
  /** New members already in another alias of their workspace: left out (see the module note). */
  skipped: T[];
  /** Members the alias has after the save (kept + joined, every workspace). */
  remaining: number;
}

/**
 * What saving the alias editor stores: of the new members `add` (diffMembers), the ones in another
 * alias of their workspace are skipped; `remaining` counts the members left. Hand2Note never saves
 * an empty alias, so the editor saves only when `remaining > 0`.
 * `editingAliasId`: the alias being edited (null when creating one).
 */
export function planAliasSave<T extends AliasEditorMember>(
  members: readonly T[],
  add: readonly T[],
  aliases: readonly AliasMembership[] | undefined,
  editingAliasId: number | null,
): AliasSavePlan<T> {
  const taken = new Map<number, Map<number, string>>();
  const takenIn = (ws: number) => {
    let m = taken.get(ws);
    if (!m) taken.set(ws, (m = aliasOfAccount(aliases, ws, editingAliasId)));
    return m;
  };
  const join: T[] = [];
  const skipped: T[] = [];
  for (const m of add) (m.aliasId === undefined && takenIn(m.workspaceId).has(m.playerId) ? skipped : join).push(m);
  return { join, skipped, remaining: members.length - skipped.length };
}

/**
 * "Create Alias From Selected Player(s)" has something to create: some report account is in no
 * alias yet. Our own choice (Hand2Note always enables it, an account may sit in several aliases
 * there): chosen to disable it when every account is already in an alias, since the new alias would
 * be empty under our one-alias-per-account rule. True while the alias list is unknown.
 */
export function canCreateAliasFrom(
  players: readonly ReportPlayer[],
  aliases: readonly AliasMembership[] | undefined,
  workspaceId: number,
): boolean {
  if (!aliases) return players.length > 0;
  const taken = aliasOfAccount(aliases, workspaceId, null);
  return players.some((p) => !taken.has(p.id));
}
