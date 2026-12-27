/**
 * The Fish and Reg rules of the user's own (docs/specs/FIELD.md §14.5), under the reg rule in the
 * Regular editor: per class its swatch and name, the rule in one line (or "No rule") and Set rule… /
 * Edit… opening MarkerRuleEditor. The two classes are fixed (lib/config/types.ts PLAYER_CLASSES); a
 * save refreshes every query (a rule changes who is Fish / Reg / No type everywhere: the Field's
 * cohorts, Names, the seat popover, the player dialog). Model: lib/config/marker-rule.ts.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { markerName } from '@/lib/config/marker-name';
import { RULE_ORDER, classOrderText, ruleSummary, withClassRule } from '@/lib/config/marker-rule';
import { playerClass, type GameTypesConfig, type PlayerClass, type PlayerClassRules } from '@/lib/config/types';
import { classDot } from '@/lib/players/class-colors';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import MarkerRuleEditor from './MarkerRuleEditor';
import OptionRow from './OptionRow';
import SectionHeader from './SectionHeader';
import { ConfigError, ConfigLoading } from './ConfigState';
import { useConfigSection } from './useConfigSection';

export default function ClassRulesSection() {
  const { env, isError, error, update, reset } = useConfigSection<PlayerClassRules>('player_class_rules', { invalidateAll: true });
  const gameTypes = useConfigSection<GameTypesConfig>('game_types');
  const [editing, setEditing] = useState<PlayerClass | null>(null);
  if (isError) return <ConfigError error={error} />;
  if (!env) return <ConfigLoading />;
  const base = gameTypes.env?.value.reg_rule;
  const minHands = base?.six_max_profile ? 10 : base?.min_hands ?? null;

  return (
    <div className="mt-4">
      <SectionHeader
        part
        title={t('Fish and Reg rules of your own')}
        onReset={reset}
        resetDescription={t('Both rules are removed. No rebuild is needed.')}
      />
      <p className="py-1 text-xs text-muted-foreground">{classOrderText(minHands)}</p>
      {RULE_ORDER.map((cls) => {
        const marker = playerClass(cls);
        const name = markerName(marker);
        const rule = env.value[cls];
        const summary = ruleSummary(rule);
        return (
          <OptionRow key={cls} id={`class-rule-${cls}`} label={t('{name} rule', { name })} changed={rule !== null}>
            <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden className={cn('size-2.5 shrink-0 rounded-pill', classDot(marker))} />
              <span className={cn('max-w-72 truncate text-sm', summary ? 'text-foreground' : 'text-muted-foreground')} title={summary || undefined}>
                {summary || t('No rule')}
              </span>
              <Button id={`class-rule-${cls}`} variant="ghost" size="xs" onClick={() => setEditing(cls)}>
                {rule ? t('Edit') : t('Set rule…')}
              </Button>
            </span>
          </OptionRow>
        );
      })}
      {editing && (
        <MarkerRuleEditor
          cls={editing}
          rule={env.value[editing]}
          open
          onOpenChange={(open) => { if (!open) setEditing(null); }}
          onSave={(rule) => update((cur) => withClassRule(cur, editing, rule))}
        />
      )}
    </div>
  );
}
