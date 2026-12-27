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
              className="brand-icon outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      className="brand-panel brand-quiet brand-feedback flex flex-col gap-1 px-3 pt-2.5 pb-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* The chip sits on the label's line, so the title has the panel's full width (Russian is longer) */}
      <span className="flex w-full items-center justify-between gap-2">
        <span className="min-w-0 truncate text-label tracking-wide text-subtle-foreground uppercase">{t('Feedback')}</span>
        <span className="brand-icon" aria-hidden>
          <MessageSquare className="size-4" />
        </span>
      </span>
      <span className="brand-feedback-title -mt-1 text-xl leading-tight font-semibold">{title}</span>
      <span className="text-xs text-muted-foreground">{hint}</span>
      <span className="text-2xs text-subtle-foreground">{t('Straight to the developer')}</span>
    </button>
  );
}
