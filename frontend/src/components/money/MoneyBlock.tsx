/**
 * One currency of the Money tab's year (docs/specs/MODERN-UI.md "Money"), everything unfolded: the
 * summary line, the months (newest first) with each payout on a line of its own and the rooms of a
 * month that has more than one, then the rooms with how they pay. Model: lib/money/view.ts.
 */
import { Fragment, type ReactNode } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { NumberField } from '@/components/configuration/NumberField';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { RoomCode } from '@/lib/config/types';
import { count, formatMonth, moneyGrouped, moneyTone, signedMoneyGrouped, toneClass } from '@/lib/format';
import type { MoneyFigures } from '@/lib/money/ledger';
import type { MoneyBlockView, MoneyMonthView, PctView } from '@/lib/money/view';
import { totalOf } from '@/lib/money/view';
import type { Payout } from '@/lib/money/types';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import PayoutForm, { type PayoutDraft } from './PayoutForm';
import type { PayoutInput } from '@/lib/money/payouts';

const NUM = 'text-right tabular-nums';
const PERCENT = { min: 0, max: 100, integer: false };
/** The percent a room gets when switched to a fixed deal. */
const DEFAULT_PERCENT = 30;

export const PCT_HINT = t('Rakeback entered ÷ (rake + jackpot fee) of the same hands.');
const OVER_HINT = t('The rakeback entered is more than this month’s rake and jackpot fee: is it for earlier months?');
export const MONTH_HINT = t('The calendar month of the hand start: the UTC time plus the room’s clock shift (Settings › Room clocks), as the Month breakdown on Results.');

/** Where the one open form is: a new payout under a month, or an edit in place of a payout. */
export type FormAt = { at: string; draft: PayoutDraft; edit: number | null };

export interface MoneyActions {
  hero: boolean;
  hideMoney: boolean;
  roomName: (room: RoomCode) => string;
  heroRooms: RoomCode[];
  fixedRooms: ReadonlyMap<RoomCode, number>;
  accountOf: (room: RoomCode, month: string) => string | null;
  form: FormAt | null;
  setForm: (f: FormAt | null) => void;
  save: (p: PayoutInput) => void;
  remove: (id: number) => void;
  setDeal: (room: RoomCode, deal: { mode: 'amounts' } | { mode: 'fixed'; percent: number }) => void;
}

function Pct({ pct }: { pct: PctView | null }) {
  if (!pct) return null;
  return <span className="text-subtle-foreground" title={pct.over ? OVER_HINT : PCT_HINT}> · {pct.text}</span>;
}

export function MoneyBlock({ block, a, newDraft, loose = true }: {
  block: MoneyBlockView;
  a: MoneyActions;
  newDraft: (month: string, room: RoomCode | null) => PayoutDraft;
  /** Shows a new payout's form for a month without a row (the header's "+ Add payout"): the first block only. */
  loose?: boolean;
}) {
  const cur = block.currency;
  const hidden = t('Hidden');
  const money = (v: number) => (a.hideMoney ? hidden : signedMoneyGrouped(v, cur));
  const cost = (v: number) => (a.hideMoney ? hidden : moneyGrouped(v, cur));
  const tone = (v: number) => (a.hideMoney ? '' : toneClass(moneyTone(v)));
  const cols = 6 + (block.jackpotCol ? 1 : 0) + (block.bonusCol ? 1 : 0);

  const rakebackCell = (f: MoneyFigures, pct: PctView | null) => {
    if (f.rakebackEntries > 0) return <>{money(f.rakeback)}<Pct pct={pct} /></>;
    if (f.estimate > 0) return <span className="text-subtle-foreground" title={t('A fixed deal: (rake + jackpot fee) × the percent, as the Rakeback stat counts. An estimate until you enter the amount.')}>{a.hideMoney ? hidden : t('≈ {amount} est.', { amount: signedMoneyGrouped(f.estimate, cur) })}</span>;
    return null;
  };
  /** A month row's "+": inside the Rakeback cell, after the amount. */
  const addButton = (m: MoneyMonthView) => a.hero && (
    <Button variant="ghost" size="icon" className="-my-1 ml-1 size-6 align-middle text-muted-foreground" aria-label={t('Add a payout for {month}', { month: formatMonth(m.month) })} title={t('Add a payout')} onClick={() => a.setForm({ at: m.month, edit: null, draft: newDraft(m.month, m.addRoom) })}>
      <Plus className="size-3.5" />
    </Button>
  );
  const cells = (f: MoneyFigures, pct: PctView | null, strong = false, add: ReactNode = null) => (
    <>
      <TableCell className={NUM}>{f.hands > 0 ? count(f.hands) : '—'}</TableCell>
      <TableCell className={cn(NUM, f.hands > 0 ? tone(f.won) : 'text-subtle-foreground', strong && 'font-semibold')}>{f.hands > 0 ? money(f.won) : '—'}</TableCell>
      <TableCell className={cn(NUM, 'text-muted-foreground')}>{f.hands > 0 ? cost(f.rake) : '—'}</TableCell>
      {block.jackpotCol && <TableCell className={cn(NUM, 'text-muted-foreground')}>{f.hands > 0 ? cost(f.jackpot) : '—'}</TableCell>}
      <TableCell className={cn(NUM, 'whitespace-nowrap')}>{rakebackCell(f, pct)}{add}</TableCell>
      {block.bonusCol && <TableCell className={NUM}>{f.bonusEntries > 0 ? money(f.bonus) : ''}</TableCell>}
      <TableCell className={cn(NUM, tone(totalOf(f)), strong && 'font-semibold')}>{money(totalOf(f))}</TableCell>
    </>
  );
  const formRow = (at: string, indent = 'pl-8'): ReactNode => a.form && a.form.at === at && (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={cols} className={indent}>
        <PayoutForm
          initial={a.form.draft}
          rooms={a.heroRooms}
          roomName={a.roomName}
          currency={cur}
          accountOf={a.accountOf}
          fixedRooms={a.fixedRooms}
          onSave={a.save}
          onCancel={() => a.setForm(null)}
        />
      </TableCell>
    </TableRow>
  );
  const payoutRow = (p: Payout) => (a.form?.edit === p.id ? <Fragment key={p.id}>{formRow(`edit|${p.id}`)}</Fragment> : (
    <TableRow key={p.id} className="group hover:bg-transparent">
      <TableCell colSpan={cols - 1} className="pl-8 text-xs text-muted-foreground">
        {p.kind === 'rakeback' ? t('Rakeback') : t('Bonus')} · {a.roomName(p.room)} · {a.hideMoney ? hidden : signedMoneyGrouped(p.amount, p.currency)}
        {!p.description.startsWith(p.kind === 'rakeback' ? 'Rakeback, ' : 'Bonus, ') && <span className="text-subtle-foreground"> · {p.description}</span>}
      </TableCell>
      <TableCell className="text-right">
        {a.hero && (
          <span className="inline-flex opacity-60 group-focus-within:opacity-100 group-hover:opacity-100">
            <Button variant="ghost" size="icon" className="-my-1 size-6" aria-label={t('Edit')} onClick={() => a.setForm({ at: `edit|${p.id}`, edit: p.id, draft: { amount: p.amount, kind: p.kind, room: p.room, month: p.month, game: p.game } })}>
              <Pencil className="size-3" />
            </Button>
            <Button variant="ghost" size="icon" className="-my-1 size-6" aria-label={t('Delete')} onClick={() => a.remove(p.id)}>
              <Trash2 className="size-3" />
            </Button>
          </span>
        )}
      </TableCell>
    </TableRow>
  ));
  const monthRows = (m: MoneyMonthView) => (
    <Fragment key={m.month}>
      <TableRow className="hover:bg-transparent">
        <TableCell className="font-medium">{formatMonth(m.month, true)}</TableCell>
        {cells(m.figures, m.pct, false, addButton(m))}
      </TableRow>
      {m.rooms.map((r) => (
        <TableRow key={r.room} className="text-muted-foreground hover:bg-transparent">
          <TableCell className="pl-8">{a.roomName(r.room)}</TableCell>
          {cells(r.figures, null)}
        </TableRow>
      ))}
      {m.payouts.map(payoutRow)}
      {formRow(m.month)}
    </Fragment>
  );
  const head = 'text-right text-label text-muted-foreground';
  const sum = block.summary;
  const listed = new Set(block.months.map((m) => m.month));

  return (
    <div className="flex flex-col gap-3">
      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm" aria-label={t('The year')}>
        <Fig label={t('Won')} value={money(sum.won)} cls={tone(sum.won)} strong />
        <Fig label={t('Rake')} value={cost(sum.rake)} />
        {block.jackpotCol && <Fig label={t('Jackpot fee')} value={cost(sum.jackpot)} />}
        <Fig label={t('Rakeback')} value={sum.rakebackEntries > 0 ? money(sum.rakeback) : '—'} extra={<Pct pct={block.pct} />} />
        <Fig label={t('Bonuses')} value={sum.bonusEntries > 0 ? money(sum.bonus) : '—'} />
        <Fig label={t('Total')} value={money(totalOf(sum))} cls={tone(totalOf(sum))} strong />
      </dl>
      {loose && a.form && a.form.edit === null && !listed.has(a.form.at) && (
        <Table className="text-sm"><TableBody>{formRow(a.form.at, 'pl-0')}</TableBody></Table>
      )}
      <Table className="w-auto text-sm [&_td]:px-3 [&_th]:px-3">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="min-w-24 text-label text-muted-foreground" title={MONTH_HINT}>{t('Month')}</TableHead>
            <TableHead className={head}>{t('Hands')}</TableHead>
            <TableHead className={head}>{t('Won')}</TableHead>
            <TableHead className={head} title={t('Rake taken from the pots won (the jackpot fee apart)')}>{t('Rake')}</TableHead>
            {block.jackpotCol && <TableHead className={head}>{t('Jackpot fee')}</TableHead>}
            <TableHead className={cn(head, 'min-w-28')} title={PCT_HINT}>{t('Rakeback')}</TableHead>
            {block.bonusCol && <TableHead className={head}>{t('Bonuses')}</TableHead>}
            <TableHead className={head} title={t('Won + the rakeback and bonuses entered')}>{t('Total')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{block.months.map(monthRows)}</TableBody>
      </Table>
      {block.rooms.length > 0 && (
        <section aria-label={t('Rooms')} className="flex flex-col gap-1.5 border-t border-border-subtle pt-3">
          <div className="grid grid-cols-[10rem_18rem_1fr] gap-x-4 text-label text-muted-foreground">
            <span>{t('Rooms')}</span>
            <span>{t('How they pay')}</span>
            <span title={PCT_HINT}>{t('Rakeback in the year')}</span>
          </div>
          {block.rooms.map((r) => (
            <Fragment key={r.room}>
              <div className="grid grid-cols-[10rem_18rem_1fr] items-center gap-x-4 text-sm">
                <span className="truncate">{a.roomName(r.room)}</span>
                <span className="flex items-center gap-2">
                  <Select
                    value={r.deal.mode}
                    disabled={!a.hero}
                    onValueChange={(v) => a.setDeal(r.room, v === 'fixed' ? { mode: 'fixed', percent: DEFAULT_PERCENT } : { mode: 'amounts' })}
                  >
                    <SelectTrigger size="sm" aria-label={t('How {room} pays', { room: a.roomName(r.room) })} className="w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="amounts">{t('I enter amounts')}</SelectItem>
                      <SelectItem value="fixed">{t('Fixed %')}</SelectItem>
                    </SelectContent>
                  </Select>
                  {r.deal.mode === 'fixed' && (
                    <>
                      <NumberField
                        value={r.deal.percent}
                        spec={PERCENT}
                        label={t('Rakeback percent of {name}', { name: a.roomName(r.room) })}
                        onCommit={(percent) => a.setDeal(r.room, { mode: 'fixed', percent })}
                        className="w-16"
                      />
                      <span className="text-muted-foreground">%</span>
                    </>
                  )}
                </span>
                <span className={cn('tabular-nums', r.estimate ? 'text-subtle-foreground' : 'text-foreground')} title={PCT_HINT}>
                  {a.hideMoney && r.amounts ? hidden : r.text}
                </span>
              </div>
              {r.drops && <p className="pl-48 text-xs text-muted-foreground">{a.roomName(r.room)}: {a.hideMoney ? hidden : r.drops}</p>}
            </Fragment>
          ))}
          <p className="text-xs text-subtle-foreground">
            {t('A fixed deal shows a grey estimate until you enter the amount, counts in the Stats tab’s Rakeback stat, and takes only bonuses here.')}
          </p>
        </section>
      )}
    </div>
  );
}

function Fig({ label, value, cls, strong = false, extra }: { label: string; value: string; cls?: string; strong?: boolean; extra?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('tabular-nums', strong ? 'font-semibold' : 'text-foreground', cls)}>{value}{extra}</dd>
    </div>
  );
}

