/**
 * One payout, entered or edited inline in the Money tab: amount, Rakeback or Bonus, room, month,
 * the games it is for (Cash default). Enter saves, Escape cancels. The account is the hero's in that
 * room (`accountOf`); the currency is the ledger block's. Storage: lib/money/payouts.ts.
 * A room on a fixed deal takes only bonuses: its rakeback is the Rakeback stat's percent already, so an
 * amount entered as rakeback would be counted twice on the Stats tab (Rakeback + Bonus).
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { BonusCurrency, RoomCode } from '@/lib/config/types';
import { parseAmount } from '@/lib/config/money';
import { isMonth, isValidPayout, type PayoutInput } from '@/lib/money/payouts';
import type { PayoutGame, PayoutKind } from '@/lib/money/types';
import { t } from '@/lib/i18n';

export interface PayoutDraft {
  amount: number | null;
  kind: PayoutKind;
  room: RoomCode;
  month: string;
  game: PayoutGame;
}

export default function PayoutForm({ initial, rooms, roomName, currency, accountOf, fixedRooms, onSave, onCancel }: {
  initial: PayoutDraft;
  /** Rooms on a fixed deal, with their percent: only Bonus can be entered for them. */
  fixedRooms: ReadonlyMap<RoomCode, number>;
  /** The hero's rooms the payout can be for. */
  rooms: readonly RoomCode[];
  roomName: (room: RoomCode) => string;
  currency: string;
  /** The hero's account in a room for a month (most hands that month), or null without one. */
  accountOf: (room: RoomCode, month: string) => string | null;
  onSave: (p: PayoutInput) => void;
  onCancel: () => void;
}) {
  const [amount, setAmount] = useState(initial.amount === null ? '' : String(initial.amount));
  const [kind, setKind] = useState<PayoutKind>(initial.kind);
  const [room, setRoom] = useState<RoomCode>(initial.room);
  const [month, setMonth] = useState(initial.month);
  const [game, setGame] = useState<PayoutGame>(initial.game);
  const value = parseAmount(amount);
  const username = accountOf(room, month) ?? '';
  const fixed = fixedRooms.get(room);
  const shownKind: PayoutKind = fixed !== undefined ? 'bonus' : kind;
  const input: PayoutInput = { room, username, amount: value ?? NaN, currency: currency as BonusCurrency, kind: shownKind, month, game };
  const valid = value !== null && isMonth(month) && isValidPayout(input);
  const save = () => { if (valid) onSave(input); };

  return (
    <form
      className="flex flex-wrap items-center gap-2 py-1"
      aria-label={t('Payout')}
      onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
    >
      <Input
        autoFocus
        aria-label={t('Amount')}
        placeholder={t('Amount')}
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        className="w-28"
      />
      <span className="text-xs text-muted-foreground">{currency}</span>
      <Select value={shownKind} onValueChange={(v) => setKind(v as PayoutKind)}>
        <SelectTrigger size="sm" aria-label={t('Kind')} className="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          {fixed === undefined && <SelectItem value="rakeback">{t('Rakeback')}</SelectItem>}
          <SelectItem value="bonus">{t('Bonus')}</SelectItem>
        </SelectContent>
      </Select>
      <Select value={room} onValueChange={(v) => setRoom(v as RoomCode)}>
        <SelectTrigger size="sm" aria-label={t('Room')} className="w-36"><SelectValue /></SelectTrigger>
        <SelectContent>
          {rooms.map((r) => <SelectItem key={r} value={r}>{roomName(r)}</SelectItem>)}
        </SelectContent>
      </Select>
      <Input
        type="month"
        aria-label={t('Month')}
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        className="w-36"
      />
      <Select value={game} onValueChange={(v) => setGame(v as PayoutGame)}>
        <SelectTrigger size="sm" aria-label={t('For')} className="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="cash">{t('Cash')}</SelectItem>
          <SelectItem value="mtt">MTT</SelectItem>
          <SelectItem value="both">{t('Both')}</SelectItem>
        </SelectContent>
      </Select>
      <Button type="submit" size="sm" disabled={!valid}>{t('Save')}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
      {!username && <span className="text-xs text-money-neg">{t('No hero account in this room')}</span>}
      {fixed !== undefined && (
        <span className="basis-full text-xs text-muted-foreground">
          {t('{room} is on a fixed {pct} % deal: the Rakeback stat counts its rakeback, so an amount here is a bonus.', { room: roomName(room), pct: fixed })}
        </span>
      )}
    </form>
  );
}
