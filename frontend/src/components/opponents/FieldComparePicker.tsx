/**
 * Field tab, "Compare with…" (FIELD.md §12): the Field part's own comparison, in the header strip.
 * Stakes, Room, Table size (another value; when the filter mixes values, a pair: your side and the
 * second), Previous period, From the bar (the bar's period / checkpoint comparison), Off. A disabled
 * choice says why. Model: lib/opponents/compare-fields.ts. Props only (the frame keeps the choice).
 */
import { useState, type ReactNode } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { effectiveA, type FieldCompareChoice, type FieldCompareOption, type FieldScopeKind, type FieldValue } from '@/lib/opponents/compare-fields';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export interface FieldComparePickerProps {
  options: FieldCompareOption[];
  /** The choice in effect (`planFieldCompare(...).choice`). */
  choice: FieldCompareChoice;
  /** The trigger's text (`pickerLabel`). */
  label: string;
  onChoice: (choice: FieldCompareChoice) => void;
}

function scopeChoice(kind: FieldScopeKind, b: string | number, a: string | number | undefined): FieldCompareChoice {
  if (kind === 'stakes') return { kind, b: String(b), ...(a === undefined ? {} : { a: String(a) }) };
  return { kind, b: Number(b), ...(a === undefined ? {} : { a: Number(a) }) };
}

const isScopeKind = (k: FieldCompareOption['kind']): k is FieldScopeKind => k === 'stakes' || k === 'room' || k === 'tsize';

function ChoiceButton({ selected, disabled, onClick, children, title }: {
  selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; title?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={selected}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn('h-control-sm justify-start px-2 text-sm', selected && 'bg-overlay-selected text-foreground')}
    >
      {children}
    </Button>
  );
}

function ScopeSection({ option, choice, onChoice }: { option: FieldCompareOption; choice: FieldCompareChoice; onChoice: (c: FieldCompareChoice) => void }) {
  const kind = option.kind as FieldScopeKind;
  const own = (choice.kind === 'stakes' || choice.kind === 'room' || choice.kind === 'tsize') && choice.kind === kind ? choice : null;
  const pair = option.aValues;
  // The pair in effect shows its A as the plan reads it; a draft only while this kind is not picked
  const ownA = own ? effectiveA(option, own.b, own.a)?.value : undefined;
  const [aDraft, setADraft] = useState<string | number | undefined>(pair?.[0]?.value);
  const a = own ? ownA : pair?.some((v) => v.value === aDraft) ? aDraft : pair?.[0]?.value;
  const bValues: FieldValue[] = option.values.filter((v) => v.value !== a || pair === null);
  return (
    <div className="flex flex-col gap-1">
      <div className="text-label font-medium text-muted-foreground uppercase">{option.label}</div>
      {option.disabled ? (
        <p className="text-xs text-subtle-foreground">{option.disabled}</p>
      ) : (
        <>
          {pair && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{t('Your side')}</span>
              <Select
                value={a === undefined ? undefined : String(a)}
                onValueChange={(v) => {
                  const next = pair.find((x) => String(x.value) === v)?.value;
                  if (!own) setADraft(next);
                  else if (next === undefined || next === ownA) return;
                  // Your side picked as the current second: the two swap
                  else if (next === own.b && ownA !== undefined) onChoice(scopeChoice(kind, ownA, next));
                  else onChoice(scopeChoice(kind, own.b, next));
                }}
              >
                <SelectTrigger size="sm" aria-label={t('Your side')} className="min-w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {pair.map((v) => <SelectItem key={String(v.value)} value={String(v.value)}>{v.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <span>{t('with')}</span>
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            {bValues.map((v) => (
              <ChoiceButton
                key={String(v.value)}
                selected={own?.b === v.value}
                onClick={() => onChoice(scopeChoice(kind, v.value, pair ? a : undefined))}
              >
                {v.name}
              </ChoiceButton>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default function FieldComparePicker({ options, choice, label, onChoice }: FieldComparePickerProps) {
  const [open, setOpen] = useState(false);
  const choose = (c: FieldCompareChoice) => {
    onChoice(c);
    setOpen(false);
  };
  const others = options.filter((o) => !isScopeKind(o.kind));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label={t('Compare two fields')} className={cn(choice.kind !== 'off' && 'text-foreground')}>
          <GitCompareArrows aria-hidden />
          <span className="max-w-56 truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-3">
        <p className="text-xs text-muted-foreground">{t('A second field next to this one, on the Field only. Your filter stays as it is.')}</p>
        {options.filter((o) => isScopeKind(o.kind)).map((o) => (
          <ScopeSection key={o.kind} option={o} choice={choice} onChoice={choose} />
        ))}
        <div className="flex flex-col gap-1">
          {others.map((o) => (
            <ChoiceButton
              key={o.kind}
              selected={choice.kind === o.kind}
              disabled={o.disabled !== null}
              title={o.disabled ?? undefined}
              onClick={() => choose(o.kind === 'previous_period' ? { kind: 'previous_period' } : o.kind === 'bar' ? { kind: 'bar' } : { kind: 'off' })}
            >
              {o.label}
            </ChoiceButton>
          ))}
          {others.filter((o) => o.disabled !== null && o.kind !== 'off').map((o) => (
            <p key={`${o.kind}-why`} className="pl-2 text-xs text-subtle-foreground">{o.label}: {o.disabled}</p>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
