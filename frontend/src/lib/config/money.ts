/**
 * Pure edits of the Rakeback and Bonuses sections (contract: RakebackConfig / BonusesConfig in
 * ./types.ts). Unit-tested.
 */
import type { BonusEntry, BonusesConfig, RakebackConfig, RakebackEntry, RoomCode } from './types';

const sameAccount = (a: { room: RoomCode; username: string }, b: { room: RoomCode; username: string }) =>
  a.room === b.room && a.username === b.username;

/** The account's percent set (added when new, replaced when listed); rows stay in room, nickname order. */
export function withRakeback(cfg: RakebackConfig, entry: RakebackEntry): RakebackConfig {
  const e = { ...entry, username: entry.username.trim() };
  const rest = cfg.players.filter((p) => !sameAccount(p, e));
  const players = [...rest, e].sort((a, b) => a.room.localeCompare(b.room) || a.username.localeCompare(b.username));
  return { players };
}

export function withoutRakeback(cfg: RakebackConfig, account: { room: RoomCode; username: string }): RakebackConfig {
  return { players: cfg.players.filter((p) => !sameAccount(p, account)) };
}

/** A new bonus id: one above the largest stored. */
export function nextBonusId(cfg: BonusesConfig): number {
  return cfg.bonuses.reduce((m, b) => Math.max(m, b.id), 0) + 1;
}

/** The bonus added with a new id; the list stays newest date first. */
export function withBonus(cfg: BonusesConfig, bonus: Omit<BonusEntry, 'id'>): BonusesConfig {
  const b: BonusEntry = { ...bonus, id: nextBonusId(cfg), username: bonus.username.trim(), description: bonus.description.trim() };
  return { bonuses: sortBonuses([...cfg.bonuses, b]) };
}

export function withoutBonus(cfg: BonusesConfig, id: number): BonusesConfig {
  return { bonuses: cfg.bonuses.filter((b) => b.id !== id) };
}

/** Newest date first, then by id. */
export function sortBonuses(list: readonly BonusEntry[]): BonusEntry[] {
  return [...list].sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
}

/**
 * Whether a bonus may be saved: Hand2Note's rule (the bonus dialog
 * saves only then): an amount above 0, a non-blank description, a non-blank nickname and a room.
 * The backend answers 422 otherwise (config_sections.BonusEntry).
 */
export function isValidBonus(b: Pick<BonusEntry, 'room' | 'username' | 'amount' | 'description'>): boolean {
  return Number.isFinite(b.amount) && b.amount > 0 && b.description.trim() !== '' && b.username.trim() !== '' && b.room !== ('' as RoomCode);
}

/** A form's amount text as a number, or null when it is not one. */
export function parseAmount(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
