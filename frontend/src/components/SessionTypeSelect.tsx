/**
 * Cash / Tournament select (Hand2Note's session-type select: Sessions "Cash/Tournament", the player
 * dialog, Statistics' game type). Shared by both layouts; the options and labels come from
 * lib/session-type.ts.
 */
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { SessionType } from '@/lib/players/types';
import { SESSION_TYPES, isSessionType, sessionLabel } from '@/lib/session-type';
import { t } from '@/lib/i18n';

export default function SessionTypeSelect({ value, onChange, label = sessionLabel, ariaLabel = t('Session type'), className }: {
  value: SessionType;
  onChange: (t: SessionType) => void;
  /** Item text (default "Cash" / "Tournament"). */
  label?: (t: SessionType) => string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => { if (isSessionType(v)) onChange(v); }}>
      <SelectTrigger size="sm" aria-label={ariaLabel} className={className ?? 'h-button'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SESSION_TYPES.map((type) => (
          <SelectItem key={type} value={type}>{label(type)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
