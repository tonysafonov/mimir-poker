import { t } from '@/lib/i18n';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import ConfirmDialog from '@/components/databases/ConfirmDialog';
import InfoTip from './InfoTip';
import { useSectionPlace } from './settings-layout';

/**
 * A section's heading line on the Settings page: its title, the caption as an ⓘ, an optional action
 * and "Reset" (asks first) on the right. `part` = the heading of one part of a section with several
 * (Regulars and fish: the rule, the colours); its title always shows. A whole section alone in its
 * group puts its ⓘ, action and Reset beside the group's title instead (settings-layout.ts).
 * `title` also names the reset.
 */
export default function SectionHeader({ title, part = false, caption, action, onReset, resetDescription }: {
  title: string;
  part?: boolean;
  caption?: string;
  /** A control beside Reset (an Add button). */
  action?: ReactNode;
  /** Present = show the reset button. Rejecting shows an error toast. */
  onReset?: () => Promise<unknown>;
  resetDescription?: string;
}) {
  const place = useSectionPlace();
  if (place.captionShown) caption = undefined;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setAsking(false);
    setBusy(true);
    try {
      await onReset?.();
    } catch (e) {
      toast.error(t("Couldn't reset {title}", { title }), { description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const reset = onReset && (
    <>
      <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => setAsking(true)} title={t('Reset to default')}>
        <RotateCcw aria-hidden />
        {t('Reset')}
      </Button>
      <ConfirmDialog
        open={asking}
        title={t('Reset {title}?', { title })}
        description={resetDescription ?? t('The settings in this section go back to their defaults.')}
        confirmLabel={t('Reset')}
        destructive
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      />
    </>
  );
  const tools = (
    <>
      {action}
      {reset}
    </>
  );

  if (!part && place.slot) {
    const help = [caption, place.extraHelp].filter(Boolean).join(' ');
    return createPortal(
      <span className="flex flex-1 items-center gap-1">
        {help && <InfoTip label={title} text={help} />}
        <span className="ml-auto flex items-center gap-1">{tools}</span>
      </span>,
      place.slot,
    );
  }
  const showTitle = part || !place.titleShown;
  if (!showTitle && !caption && !onReset && !action) return null;
  return (
    <div className="flex min-h-row items-center gap-1.5 pt-2">
      {showTitle && <h3 className="text-label font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>}
      {caption && <InfoTip label={title} text={caption} />}
      <span className="ml-auto flex items-center gap-1">{tools}</span>
    </div>
  );
}
