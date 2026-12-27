import { t } from '@/lib/i18n';
import type { ReactNode } from 'react';
import InfoTip from './InfoTip';

/** One setting: label (+ ⓘ with its explanation, + "changed" dot) on the left, the control on the right, a hairline under it. */
export default function OptionRow({ id, label, help, changed = false, error, children }: {
  /** Id of the control, so the label is clickable. */
  id?: string;
  label: string;
  help?: string;
  /** The value differs from its default. */
  changed?: boolean;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-row items-center justify-between gap-6 border-b border-border-subtle py-1">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <label htmlFor={id} className="text-sm">{label}</label>
          {help && <InfoTip label={label} text={help} />}
          {changed && (
            <span className="inline-flex" title={t('Changed from default')}>
              <span aria-hidden className="size-1.5 rounded-pill bg-primary" />
              <span className="sr-only">{t('changed from default')}</span>
            </span>
          )}
        </div>
        {error && <p role="alert" className="mt-0.5 text-xs text-money-neg">{error}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
