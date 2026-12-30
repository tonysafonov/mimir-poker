/**
 * The feedback panel above the database picker opens the feedback window
 * (components/feedback/FeedbackHost). The folded rail shows a message chip with the same
 * text in its tooltip.
 */
import { MessageSquare } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSidebar } from '@/components/ui/sidebar';
import { openFeedback } from '@/lib/feedback/open';
import { t } from '@/lib/i18n';

export default function RailFeedback() {
  const { state, isMobile } = useSidebar();
  const title = t('Tell us');
  const hint = t('Bugs, numbers, ideas');

  if (state === 'collapsed' && !isMobile) {
    return (
      <div className="flex justify-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => openFeedback()}
              aria-label={`${t('Feedback')}: ${hint}`}
              className="brand-icon brand-feedback-chip focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <MessageSquare className="size-4" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">
            <span className="flex flex-col gap-1">
              <span>{title}</span>
              <span>{hint}</span>
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => openFeedback()}
      className="brand-panel brand-quiet brand-feedback flex flex-col gap-1 px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="sr-only">{t('Feedback')}</span>
      <span className="flex min-h-control-sm w-full items-center justify-between gap-1">
        <span className="brand-feedback-title text-sm font-medium text-foreground">{title}</span>
        <MessageSquare className="size-4 shrink-0 text-highlight" aria-hidden />
      </span>
      <span className="text-xs text-muted-foreground">{hint}</span>
      <span className="text-label text-subtle-foreground">{t('Straight to the developer')}</span>
    </button>
  );
}
