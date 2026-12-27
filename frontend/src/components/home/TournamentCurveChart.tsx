/** Net won per tournament, added up: one currency, a step per tournament, counted on the X axis. Model: lib/home/tournament-curve.ts. */
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, chartColors } from '@/lib/chart-theme';
import { axisMoney, moneyIn as money, type CurvePoint, type TournamentCurve } from '@/lib/home/tournament-curve';
import { t } from '@/lib/i18n';

function Tip({ active, payload, currency, hidden }: { active?: boolean; payload?: readonly { payload: CurvePoint }[]; currency: string | null; hidden: boolean }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="rounded-control border border-border bg-popover px-2 py-1 text-xs">
      <p className="text-foreground">{p.name || t('Tournament {n}', { n: p.n })}</p>
      {!hidden && <p className="text-muted-foreground">{money(p.net, currency)} · {t('total {total}', { total: money(p.total, currency) })}</p>}
    </div>
  );
}

export default function TournamentCurveChart({ curve, height, hideMoney }: { curve: TournamentCurve; height: number; hideMoney: boolean }) {
  const data = [{ n: 0, name: t('Start'), net: 0, total: 0 }, ...curve.points];
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 14, left: 0 }}>
        <CartesianGrid stroke={chartColors.grid} vertical={false} />
        <XAxis dataKey="n" tick={axisTick()} stroke={chartColors.grid} allowDecimals={false} label={{ value: t('tournaments'), position: 'insideBottom', offset: -12, ...axisTick() }} />
        <YAxis tick={hideMoney ? false : axisTick()} stroke={chartColors.grid} width={hideMoney ? 8 : 64} tickFormatter={(v: number) => axisMoney(v, curve.currency)} />
        <ReferenceLine y={0} stroke={chartColors.zeroLine} />
        <Tooltip content={<Tip currency={curve.currency} hidden={hideMoney} />} />
        <Area type="stepAfter" dataKey="total" stroke={chartColors.main} strokeWidth={2} fill={chartColors.main} fillOpacity={0.12} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
