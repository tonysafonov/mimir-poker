/**
 * Field tab, the header strip of the Field part (FIELD.md §2.3, §3.3, §4.5, §12): the cohort switch
 * (cash) or the tournament line, the GG line (the part's one statement of it), the mixed-scope line
 * with its narrowing buttons, the "Compare with…" picker, and the lines under the strip (the
 * comparison's source line, the bar's comparison not read here, situation steps not applied).
 * Models: lib/opponents/cohort.ts, lib/opponents/compare-fields.ts. Props only.
 */
import { OpenStatsLink } from '@/components/stats/OpenStatsLink';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { TOURNAMENT_COHORT_LINE, ggLine, type MixedScope } from '@/lib/opponents/cohort';
import { unstableRooms } from '@/lib/opponents/model';
import type { SessionType } from '@/lib/players/types';
import type { Step } from '@/lib/reports/types';
import type { CohortKey, FieldResponse } from '@/lib/opponents/types';
import CohortSwitch from './CohortSwitch';
import { t } from '@/lib/i18n';

export interface FieldHeaderProps {
  /** The A side's field (the switch's counts and disabled states). */
  field: FieldResponse;
  /** The filter's own field, unnarrowed by the picker: its rooms say the GG line. */
  scopeField: FieldResponse;
  sessionType: SessionType;
  cohort: CohortKey;
  onCohort: (key: CohortKey) => void;
  targetName: string | null;
  /** The mixed-scope line (`mixedScope`); null = nothing mixed. */
  mixed: MixedScope | null;
  /** Narrow the global filter to one stake / table size / room. */
  onNarrow: (step: Step) => void;
  /** The "Compare with…" picker. */
  picker: ReactNode;
  /** Lines under the strip, in order. */
  lines: readonly string[];
  /** A refetch is under way: the old numbers stay, "Updating…" says so. */
  updating: boolean;
}

export default function FieldHeader({
  field, scopeField, sessionType, cohort, onCohort, targetName, mixed, onNarrow, picker, lines, updating,
}: FieldHeaderProps) {
  const gg = ggLine(unstableRooms(scopeField.scope.rooms.map((r) => r.name)), scopeField.type_rule.min_hands);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {sessionType === 'cash' ? (
          <CohortSwitch field={field} cohort={cohort} onCohort={onCohort} targetName={targetName} />
        ) : (
          <p className="pl-1 text-sm text-muted-foreground">{TOURNAMENT_COHORT_LINE}</p>
        )}
        <div className="ml-auto flex items-center gap-3">
          {updating && <span role="status" className="text-xs text-subtle-foreground">{t('Updating…')}</span>}
          <OpenStatsLink id="field.pooled_rate" />
          {picker}
        </div>
      </div>
      {sessionType === 'cash' && gg && <p className="max-w-prose pl-1 text-xs text-muted-foreground">{gg}</p>}
      {mixed && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-1 text-xs text-muted-foreground">
          <span>{mixed.line}</span>
          {mixed.buttons.map((b) => (
            <Button
              key={`${b.kind}-${b.label}`}
              variant="outline"
              size="xs"
              title={t('Narrow the filter to {value}', { value: b.label })}
              onClick={() => onNarrow(b.step)}
            >
              {b.label}
            </Button>
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <div className="flex flex-col gap-0.5 pl-1 text-xs text-muted-foreground">
          {lines.map((line) => <p key={line}>{line}</p>)}
        </div>
      )}
    </div>
  );
}
