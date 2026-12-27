import { t } from '@/lib/i18n';
import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import type { GameTypesConfig, RegRule } from '@/lib/config/types';
import { NumberField, RangeField } from './NumberField';
import OptionRow from './OptionRow';
import SectionHeader from './SectionHeader';
import { ConfigError, ConfigLoading } from './ConfigState';
import { useConfigSection } from './useConfigSection';

type RangeKey = 'vpip' | 'pfr' | 'vpip_minus_pfr' | 'limp';
const RANGES: { key: RangeKey; label: string; help: string }[] = [
  { key: 'vpip', label: 'VPIP', help: t('A player is a regular when their VPIP is inside this range (percent, both ends included).') },
  { key: 'pfr', label: 'PFR', help: t('PFR must be inside this range.') },
  { key: 'vpip_minus_pfr', label: 'VPIP − PFR', help: t('The gap between VPIP and PFR must be inside this range.') },
  { key: 'limp', label: 'Limp', help: t('The limp percentage must be inside this range.') },
];

const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

export default function GameTypesSection() {
  const { env, isError, error, update, reset } = useConfigSection<GameTypesConfig>('game_types', {
    invalidate: [['players', 'card']],
  });
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  if (isError) return <ConfigError error={error} />;
  if (!env) return <ConfigLoading />;
  const rule = env.value.reg_rule;
  const def = env.default.reg_rule;
  const set = (patch: Partial<RegRule>) => update((cur) => ({ ...cur, reg_rule: { ...cur.reg_rule, ...patch } }));
  const err = (k: string) => (m: string | null) => setErrors((p) => (p[k] === m ? p : { ...p, [k]: m }));

  return (
    <div>
      <SectionHeader
        title={t('Who is regular?')}
        caption={rule.six_max_profile ? t('6-max cash · Fish from 10 hands, Reg from 20') : t('A player with enough hands is a regular when every range below holds. Everyone else is a fish.')}
        onReset={reset}
        resetDescription={def.six_max_profile
          ? t('Reset saved ranges and turn on the 6-max cash profile?')
          : t('Reset saved ranges and turn off the 6-max cash profile?')}
      />
      <OptionRow id="reg-six-max" label={t('6-max cash profile')} changed={!!rule.six_max_profile !== !!def.six_max_profile}
        help={t('Only six-seat cash tables determine the automatic class. Your saved ranges return when you switch this off.')}>
        <Switch id="reg-six-max" checked={!!rule.six_max_profile} onCheckedChange={(enabled) => set({ six_max_profile: enabled })} />
      </OptionRow>
      {rule.six_max_profile ? (
        <div className="space-y-2 py-2 text-sm">
          <p>{t('Fish from 10 hands if VPIP ≥ 55% with a gap of at least 25 points, or at least 3 limps with Limp ≥ 30%.')}</p>
          <p>{t('From 20 hands, Fish also includes VPIP ≥ 40% with a gap of at least 15 points, or at least 3 limps with Limp ≥ 20%.')}</p>
          <p>{t('From 30 hands, Fish also includes VPIP ≥ 30% with a gap of at least 20 points, or VPIP ≥ 55% regardless of PFR.')}</p>
          <p>{t('Reg from 20 hands if VPIP ≤ 32%, PFR ≥ 10%, gap 0–10 points and Limp ≤ 10% over at least 8 limp opportunities.')}</p>
          <p className="text-muted-foreground">{t('Gap means VPIP minus PFR. VPIP needs 8 opportunities. PFR also needs 8 unless VPIP alone decides the class. Other players stay unclassified.')}</p>
        </div>
      ) : (
        <>
          <OptionRow id="reg-min-hands" label={t('Minimum hands')} help={t('Players with fewer hands than this are always fish.')} changed={rule.min_hands !== def.min_hands} error={errors.min_hands}>
            <NumberField id="reg-min-hands" value={rule.min_hands} spec={{ min: 0, max: 10_000_000 }} onCommit={(v) => set({ min_hands: v })} onError={err('min_hands')} />
          </OptionRow>
          {RANGES.map((r) => (
            <OptionRow key={r.key} id={`reg-${r.key}-from`} label={r.label} help={r.help} changed={!same(rule[r.key], def[r.key])} error={errors[r.key]}>
              <RangeField idPrefix={`reg-${r.key}`} label={r.label} value={rule[r.key]} spec={{ min: 0, max: 100 }} onCommit={(v) => set({ [r.key]: v })} onError={err(r.key)} />
            </OptionRow>
          ))}
          <p className="py-1 text-label uppercase tracking-wide text-subtle-foreground">{t('or')}</p>
          <OptionRow id="reg-auto" label={t('Always a regular from (hands)')} help={t('At or above this many hands a player is a regular whatever their stats say. 0 turns it off.')} changed={rule.auto_reg_hands !== def.auto_reg_hands} error={errors.auto_reg_hands}>
            <NumberField id="reg-auto" value={rule.auto_reg_hands} spec={{ min: 0, max: 100_000_000 }} onCommit={(v) => set({ auto_reg_hands: v })} onError={err('auto_reg_hands')} className="h-control-sm w-24" />
          </OptionRow>
        </>
      )}
    </div>
  );
}
