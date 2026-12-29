/**
 * Money tab (docs/specs/MODERN-UI.md "Money"): the hero's cash money of one year, everything unfolded —
 * Won, rake and jackpot fee from the hands, the rakeback and bonuses the player enters, month by month
 * and room by room. It reads no global filter: the hero accounts of the active database, whoever the
 * rail's player is. Data: GET /api/money/hero (lib/money/types.ts); model: lib/money/view.ts; blocks:
 * components/money/.
 */
import { OpenStatsLink } from '@/components/stats/OpenStatsLink';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Download, Plus } from 'lucide-react';
import HideMoneyButton from '@/components/HideMoneyButton';
import FixedDealDialog from '@/components/money/FixedDealDialog';
import { MoneyBlock, type FormAt, type MoneyActions } from '@/components/money/MoneyBlock';
import { useMoneyConfig, useSites } from '@/components/money/use-money';
import { HeaderRow } from '@/components/shell/HeaderRow';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useHideMoney } from '@/hooks/useHideMoney';
import { withoutBonus } from '@/lib/config/money';
import type { RoomCode } from '@/lib/config/types';
import { formatLocalDate, signedMoneyGrouped } from '@/lib/format';
import { heroMoneyQuery } from '@/lib/money/api';
import { ledgerCsv, ledgerCsvFile } from '@/lib/money/csv';
import { withRoomDeal } from '@/lib/money/deals';
import { useModernFilter } from '../filter/FilterContext';
import { asBonuses, payoutsOf, rakebackOfRoom, withPayout, withPayoutEdited, withoutPayouts, type PayoutInput } from '@/lib/money/payouts';
import { moneyYear, moneyYears, yearLedger } from '@/lib/money/view';
import { t } from '@/lib/i18n';

const SELECT = 'h-7 border-transparent bg-transparent px-1.5 text-sm shadow-none hover:bg-overlay-hover dark:bg-transparent dark:hover:bg-overlay-hover';

/** The previous calendar month of `today` ('YYYY-MM-DD'): what "+ Add payout" prefills. */
export function lastMonth(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const Dot = () => <span aria-hidden className="text-subtle-foreground select-none">·</span>;

export default function MoneyScreen() {
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  // Money reads no global filter; only its session type, to say that this tab is cash either way
  const { sessionType } = useModernFilter();
  const { data, isPending, error } = useQuery(heroMoneyQuery(activeWorkspaceId));
  const config = useMoneyConfig();
  const sites = useSites();
  const [hideMoney, toggleMoney] = useHideMoney();
  const [picked, setPicked] = useState<number | null>(null);
  const [form, setForm] = useState<FormAt | null>(null);
  // a room going to a fixed deal with rakeback amounts entered: what becomes of them (FixedDealDialog)
  const [pending, setPending] = useState<{ room: RoomCode; percent: number; ids: number[] } | null>(null);
  const today = formatLocalDate();

  const payouts = useMemo(() => payoutsOf(config.bonuses.env?.value), [config.bonuses.env]);
  const years = useMemo(() => moneyYears(data, payouts), [data, payouts]);
  const year = picked !== null && years.includes(picked) ? picked : years[0] ?? Number(today.slice(0, 4));
  const rakeback = config.rakeback.env?.value;
  const view = useMemo(() => (data ? moneyYear({ data, payouts, rakeback, year }) : null), [data, payouts, rakeback, year]);

  const roomName = (room: RoomCode) => sites.data?.find((s) => s.code === room)?.name ?? room;
  const heroRooms = useMemo(() => [...new Set((data?.accounts ?? []).filter((a) => a.hero).map((a) => a.room))].sort(), [data]);
  const fixedRooms = useMemo(() => new Map((view?.blocks[0]?.rooms ?? []).flatMap((r) => (r.deal.mode === 'fixed' ? [[r.room, r.deal.percent] as const] : []))), [view]);
  const accountOf = useMemo(() => {
    const best = new Map<string, { name: string; hands: number }>();
    const names = new Map((data?.accounts ?? []).map((a) => [a.player_id, a]));
    for (const r of data?.rows ?? []) {
      const a = names.get(r.player_id);
      if (!a?.hero) continue;
      const k = `${r.room}|${r.month}`;
      const cur = best.get(k);
      if (!cur || r.hands > cur.hands) best.set(k, { name: a.username, hands: r.hands });
    }
    return (room: RoomCode, month: string) => best.get(`${room}|${month}`)?.name
      ?? data?.accounts.find((a) => a.hero && a.room === room)?.username ?? null;
  }, [data]);
  const newDraft = (month: string, room: RoomCode | null) => {
    const r = room ?? heroRooms[0] ?? 'GG';
    return { amount: null, kind: fixedRooms.has(r) ? 'bonus' as const : 'rakeback' as const, room: r, month, game: 'cash' as const };
  };
  const actions: MoneyActions = {
    hero: !!data?.hero,
    hideMoney,
    roomName,
    heroRooms,
    fixedRooms,
    accountOf,
    form,
    setForm,
    save: (p: PayoutInput) => {
      const edit = form?.edit ?? null;
      config.bonuses.update((cur) => (edit === null ? withPayout(cur, p, today) : withPayoutEdited(cur, edit, p, today)));
      setForm(null);
    },
    remove: (id) => config.bonuses.update((cur) => withoutBonus(cur, id)),
    setDeal: (room, deal) => {
      const usernames = new Set((data?.accounts ?? []).filter((x) => x.hero && x.room === room).map((x) => x.username));
      const ids = deal.mode === 'fixed' && !fixedRooms.has(room) ? rakebackOfRoom(payouts, room, usernames).map((p) => p.id) : [];
      if (deal.mode === 'fixed' && ids.length > 0) {
        setPending({ room, percent: deal.percent, ids });
        return;
      }
      applyDeal(room, deal);
    },
  };
  function applyDeal(room: RoomCode, deal: { mode: 'amounts' } | { mode: 'fixed'; percent: number }) {
    config.rakeback.update((cur) => withRoomDeal(cur, data?.accounts ?? [], room, deal));
  }
  const settle = (keep: boolean) => {
    if (!pending) return;
    config.bonuses.update((cur) => (keep ? asBonuses(cur, pending.ids) : withoutPayouts(cur, pending.ids)));
    applyDeal(pending.room, { mode: 'fixed', percent: pending.percent });
    setPending(null);
  };
  const names = [...new Set((data?.accounts ?? []).map((a) => a.username))].join(', ');
  const exportCsv = () => {
    if (!data) return;
    const ledger = yearLedger(data, payouts, rakeback, year);
    download(ledgerCsv(ledger, (r) => roomName(r as RoomCode)), ledgerCsvFile(year));
  };

  const header = (
    <HeaderRow>
      <span className="truncate text-muted-foreground">{names || t('No hero account')}</span>
      {activeWorkspace && <><Dot /><span className="truncate text-muted-foreground">{activeWorkspace.name}</span></>}
      <Dot />
      <span className="text-foreground">{t('Cash')}</span>
      <span className="text-xs text-subtle-foreground" title={t('Tournament money is on Results with the Tournament session type.')}>{t('(tournaments not yet)')}</span>
      <Dot />
      <Select value={String(year)} onValueChange={(v) => { setPicked(Number(v)); setForm(null); }}>
        <SelectTrigger size="sm" aria-label={t('Year')} className={SELECT}><SelectValue /></SelectTrigger>
        <SelectContent>
          {(years.length ? years : [year]).map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
        </SelectContent>
      </Select>
      <div className="ml-auto flex items-center gap-1">
        <OpenStatsLink id="money.total" />
        <HideMoneyButton hidden={hideMoney} onToggle={toggleMoney} />
        {data?.hero && (
          <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs" onClick={() => setForm({ at: lastMonth(today), edit: null, draft: newDraft(lastMonth(today), null) })}>
            <Plus className="size-3.5" aria-hidden />
            {t('Add payout')}
          </Button>
        )}
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs text-muted-foreground" disabled={!view || view.blocks.length === 0} onClick={exportCsv} title={t('The year by month, room and currency, with the amounts entered')}>
          <Download className="size-3.5" aria-hidden />
          {t('CSV')}
        </Button>
      </div>
    </HeaderRow>
  );

  let body;
  if (error) body = <p role="alert" className="text-sm text-money-neg">{t("Couldn't load the money: {message}", { message: error.message })}</p>;
  else if (isPending || !data || !view) body = <div className="flex flex-col gap-2" aria-busy>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-row-report w-full" />)}</div>;
  else if (!data.hero) {
    body = (
      <p className="text-sm text-muted-foreground">
        {t('This database has no hero account, so there is no money of yours to show.')}{' '}
        <Link to="/databases#you" className="text-primary underline-offset-2 hover:underline">{t('Set your hero accounts')}</Link>
      </p>
    );
  } else if (view.blocks.length === 0 && !form) body = <p className="text-sm text-muted-foreground">{t('No cash hands or payouts in {year}.', { year })}</p>;
  else {
    body = (
      <>
        {view.blocks.map((b, i) => (
          <section key={b.currency} aria-label={b.currency} className="flex flex-col gap-2">
            {view.blocks.length > 1 && <h2 className="text-sm font-medium text-foreground">{b.currency}</h2>}
            <MoneyBlock block={b} a={actions} newDraft={newDraft} loose={i === 0} />
          </section>
        ))}
        {view.blocks.length === 0 && form && <MoneyBlock block={{ currency: 'USD', summary: emptyFigures(), pct: null, jackpotCol: false, bonusCol: false, months: [], rooms: [] }} a={actions} newDraft={newDraft} />}
        {view.tournament.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('Tournament payouts, not in these totals: {n}', { n: view.tournament.length })}
            {!hideMoney && ` · ${view.tournament.map((p) => signedMoneyGrouped(p.amount, p.currency)).join(', ')}`}
          </p>
        )}
        {view.payouts === 0 && <p className="text-xs text-muted-foreground">{t('No rakeback entered: Total is Won.')}</p>}
      </>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto">
      {header}
      {sessionType === 'tournament' && (
        <p role="note" className="text-sm text-muted-foreground">
          {t('Money shows your cash games only, also while the filter is on tournaments.')}{' '}
          <Link to="/explore/results" className="text-primary underline-offset-2 hover:underline">{t('Tournament results are on Results')}</Link>
        </p>
      )}
      {body}
      {pending && (
        <FixedDealDialog
          room={roomName(pending.room)}
          count={pending.ids.length}
          onKeep={() => settle(true)}
          onDelete={() => settle(false)}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}

function emptyFigures() {
  return { hands: 0, won: 0, rake: 0, jackpot: 0, rakeback: 0, rakebackEntries: 0, bonus: 0, bonusEntries: 0, estimate: 0, dropPots: 0, dropWonPots: 0, dropWon: 0, dropShare: 0 };
}
