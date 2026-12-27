/**
 * The rule of one player class, Fish or Reg (docs/specs/FIELD.md §14.5): Minimum hands, then one row
 * per stat (a checkbox to use it, its low and high bounds), checked as typed. Save stores the rule,
 * Remove rule drops it; both go through the section's save (ClassRulesSection: useConfigSection,
 * which refreshes every query). Model: lib/config/marker-rule.ts.
 */
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { RULE_STATS, draftOf, readDraft, ruleSummary, setRangeText, toggleRange, type RuleDraft } from '@/lib/config/marker-rule';
import { playerClass, type MarkerRule, type PlayerClass } from '@/lib/config/types';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { markerName } from '@/lib/config/marker-name';

export interface MarkerRuleEditorProps {
  /** The class the rule puts players in. */
  cls: PlayerClass;
  /** Its stored rule; null = none yet. */
  rule: MarkerRule | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Save the rule (a rule) or remove it (null). */
  onSave: (rule: MarkerRule | null) => void;
}

function Editor({ stored, onSave, onClose }: { stored: MarkerRule | null; onSave: (rule: MarkerRule | null) => void; onClose: () => void }) {
  const id = useId();
  const [draft, setDraft] = useState<RuleDraft>(() => draftOf(stored));
  const read = readDraft(draft);
  const { errors } = read;
  const summary = read.rule ? ruleSummary(read.rule) : '';

  const save = () => {
    if (!read.rule) return;
    onSave(read.rule);
    onClose();
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-min`} className="w-40 text-sm text-muted-foreground">{t('Minimum hands')}</label>
          <Input
            id={`${id}-min`}
            inputMode="numeric"
            value={draft.minHands}
            aria-invalid={!!errors.minHands}
            aria-describedby={errors.minHands ? `${id}-min-error` : undefined}
            className="w-28"
            onChange={(e) => setDraft({ ...draft, minHands: e.target.value })}
          />
          <span className="text-xs text-muted-foreground">{t('cash hands in the database')}</span>
        </div>
        {errors.minHands && <p id={`${id}-min-error`} className="text-xs text-destructive">{errors.minHands}</p>}
      </div>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-label text-muted-foreground">{t('Stats he must fall within (from–to, inclusive)')}</legend>
        {RULE_STATS.map((s) => {
          const d = draft.ranges[s.key];
          const error = d.on ? errors.ranges[s.key] : undefined;
          const checkId = `${id}-${s.key}`;
          return (
            <div key={s.key} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <div className="flex w-40 items-center gap-2">
                  <Checkbox id={checkId} checked={d.on} onCheckedChange={(v) => setDraft(toggleRange(draft, s.key, v === true))} />
                  <label htmlFor={checkId} className={cn('text-sm', d.on ? 'text-foreground' : 'text-muted-foreground')}>{s.label}</label>
                </div>
                <Input
                  aria-label={t('{label} from', { label: s.label })}
                  inputMode="decimal"
                  value={d.lo}
                  disabled={!d.on}
                  aria-invalid={!!error}
                  className="w-20"
                  onChange={(e) => setDraft(setRangeText(draft, s.key, 'lo', e.target.value))}
                />
                <span aria-hidden className="text-muted-foreground">–</span>
                <Input
                  aria-label={t('{label} to', { label: s.label })}
                  inputMode="decimal"
                  value={d.hi}
                  disabled={!d.on}
                  aria-invalid={!!error}
                  className="w-20"
                  onChange={(e) => setDraft(setRangeText(draft, s.key, 'hi', e.target.value))}
                />
                <span className="text-xs text-muted-foreground">{s.unit}</span>
              </div>
              {error && <p className="pl-42 text-xs text-destructive">{error}</p>}
            </div>
          );
        })}
      </fieldset>

      <p className={cn('min-h-4 text-xs', errors.rule ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
        {errors.rule ?? summary}
      </p>

      <DialogFooter className="gap-2 sm:justify-between">
        {stored ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            onClick={() => {
              onSave(null);
              onClose();
            }}
          >
            {t('Remove rule')}
          </Button>
        ) : <span />}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" disabled={!read.rule}>{t('Save')}</Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export default function MarkerRuleEditor({ cls, rule, open, onOpenChange, onSave }: MarkerRuleEditorProps) {
  const name = markerName(playerClass(cls));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Rule for {name}', { name })}</DialogTitle>
          <DialogDescription>
            {t('Every player with at least the minimum hands whose checked stats all fall within their ranges is a {name}, unless you set his class by hand. A player both rules match is a Reg. Rules read his cash hands in this database, as of now; in tournaments his class comes from his cash hands.', { name })}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted while open: the draft starts from the stored rule each time */}
        {open && <Editor stored={rule} onSave={onSave} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
