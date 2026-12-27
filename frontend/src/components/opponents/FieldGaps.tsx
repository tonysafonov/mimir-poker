/**
 * Field tab, "Where you differ from the field" (FIELD.md §4.4): where the target's own numbers stand
 * clearly apart from the shown cohort's (lib/opponents/field.ts `fieldGaps`), named: "You 27 · Fish
 * 17 · +10 points". Neutral colour: the field is not a target, and a gap is worth a look, not a
 * verdict. Props only.
 */
import { gapWords, type FieldGap } from '@/lib/opponents/field';
import { t } from '@/lib/i18n';

export interface FieldGapsProps {
  gaps: FieldGap[];
  /** "You", or the target's name. */
  youCaption: string;
  /** The cohort compared with: "All opponents", "Fish", "Regs", "No type". */
  fieldName: string;
}

export function FieldGaps({ gaps, youCaption, fieldName }: FieldGapsProps) {
  if (gaps.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('No clear difference.')}</p>;
  }
  return (
    <ul className="flex flex-col">
      {gaps.map((g) => (
        <li key={g.id} className="grid grid-cols-[minmax(7rem,1fr)_auto_5rem] items-baseline gap-x-4 border-b border-border-subtle py-1 text-sm last:border-b-0">
          <span className="truncate text-muted-foreground">{g.label}</span>
          <span className="text-muted-foreground tabular-nums">
            {youCaption} <span className="font-medium text-foreground">{g.you}</span>
            <span aria-hidden> · </span>
            {fieldName} <span className="text-foreground">{g.field}</span>
          </span>
          <span className="text-right text-foreground tabular-nums" title={t('{name} minus {field}, in points', { name: youCaption, field: fieldName })}>
            {gapWords(g)}
          </span>
        </li>
      ))}
    </ul>
  );
}
