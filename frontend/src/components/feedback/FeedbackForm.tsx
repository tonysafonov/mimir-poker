/**
 * The app's feedback form accepts a message, an optional reply address and optional
 * technical details that the user can preview. The server checks a hidden honeypot field
 * and the time since opening (frontend/api/_feedback.ts).
 *
 * Closing keeps the draft until it is sent. Each opening requires fresh consent for diagnostics.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { sendFeedback } from '@/lib/feedback/client';
import { draftProblem, feedbackBody, type Draft, type DraftProblem } from '@/lib/feedback/tech';
import { FEEDBACK_LIMITS, type FeedbackError, type FeedbackSource, type FeedbackTech } from '@/lib/feedback/types';
import { cn } from '@/lib/utils';

export interface FeedbackCopy {
  message: string;
  messagePlaceholder: string;
  email: string;
  emailHint: string;
  attach: string;
  attachHint: string;
  showSent: string;
  /** Labels of the technical info fields, in the preview. */
  techLabels: Record<keyof FeedbackTech, string>;
  send: string;
  sending: string;
  sentTitle: string;
  sentBody: string;
  sendAnother: string;
  problems: Record<DraftProblem, string>;
  errors: Record<FeedbackError, string>;
}

const EMPTY: Draft = { message: '', email: '', attach: false, website: '' };
const drafts = new Map<FeedbackSource, Draft>();

const TECH_ORDER: (keyof FeedbackTech)[] = [
  'app_version', 'os', 'arch', 'language', 'hands', 'tournament_hands', 'databases', 'screen', 'errors',
];

function TechPreview({ tech, labels }: { tech: FeedbackTech; labels: FeedbackCopy['techLabels'] }) {
  const rows = TECH_ORDER.filter((k) => tech[k] !== undefined);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-control bg-surface-sunken p-2.5 text-xs">
      {rows.map((k) => {
        const v = tech[k];
        return (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{labels[k]}</dt>
            <dd className="min-w-0 break-words">
              {Array.isArray(v) ? (
                <ul className="flex flex-col gap-0.5 font-mono text-2xs">
                  {v.map((line, i) => <li key={i}>{line}</li>)}
                </ul>
              ) : typeof v === 'number' ? v.toLocaleString() : v}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export default function FeedbackForm({
  copy, source, lang, tech, autoFocus, className,
}: {
  lang: 'en' | 'ru';
  autoFocus?: boolean;
  className?: string;
} & (
  | { source: 'app'; copy: FeedbackCopy; tech: FeedbackTech | null }
  | { source: 'site'; copy: Omit<FeedbackCopy, 'attach' | 'attachHint' | 'showSent' | 'techLabels'>; tech: null }
)) {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => drafts.get(source) ?? EMPTY);
  const [state, setState] = useState<'editing' | 'sending' | 'sent'>('editing');
  const [error, setError] = useState<FeedbackError | null>(null);
  const [tried, setTried] = useState(false);
  // When the form appeared (the function's "sent too fast" rule)
  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = Date.now();
  }, []);

  useEffect(() => {
    drafts.set(source, { ...draft, attach: false });
  }, [source, draft]);

  const problem = draftProblem(draft.message, draft.email);
  const shown = tried ? problem : draft.message.trim().length > FEEDBACK_LIMITS.messageMax ? 'message_long' : null;
  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setError(null);
  };
  const hasTech = source === 'app' && tech !== null && Object.keys(tech).length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || state === 'sending') return;
    setState('sending');
    setError(null);
    const res = await sendFeedback(feedbackBody(draft, source, lang, hasTech ? tech : null, Date.now() - openedAt.current));
    if (res.ok) {
      drafts.delete(source);
      setDraft(EMPTY);
      setTried(false);
      setState('sent');
    } else {
      setError(res.error);
      setState('editing');
    }
  };

  if (state === 'sent') {
    return (
      <div role="status" className={cn('flex flex-col items-start gap-2 py-2', className)}>
        <div className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="size-4 text-primary" aria-hidden />
          {copy.sentTitle}
        </div>
        <p className="text-sm text-muted-foreground">{copy.sentBody}</p>
        <Button variant="outline" size="sm" onClick={() => { openedAt.current = Date.now(); setState('editing'); }}>
          {copy.sendAnother}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className={cn('flex flex-col gap-3 text-left', className)}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-message`} className="text-sm font-medium">{copy.message}</label>
        <Textarea
          id={`${id}-message`}
          value={draft.message}
          onChange={(e) => update({ message: e.target.value })}
          placeholder={copy.messagePlaceholder}
          rows={5}
          autoFocus={autoFocus}
          aria-invalid={shown === 'message_short' || shown === 'message_long' ? true : undefined}
          className="min-h-28 resize-y"
        />
        {(shown === 'message_short' || shown === 'message_long') && (
          <p className="text-xs text-destructive">{copy.problems[shown]}</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-email`} className="text-sm font-medium">{copy.email}</label>
        <Input
          id={`${id}-email`}
          type="email"
          autoComplete="email"
          value={draft.email}
          onChange={(e) => update({ email: e.target.value })}
          aria-invalid={shown === 'email' ? true : undefined}
          aria-describedby={`${id}-email-hint`}
        />
        <p id={`${id}-email-hint`} className={cn('text-xs', shown === 'email' ? 'text-destructive' : 'text-muted-foreground')}>
          {shown === 'email' ? copy.problems.email : copy.emailHint}
        </p>
      </div>

      {/* Honeypot: off screen and out of the tab order; people never fill it */}
      <div aria-hidden className="sr-only">
        <input id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" value={draft.website} onChange={(e) => update({ website: e.target.value })} />
      </div>

      {hasTech && source === 'app' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${id}-attach`}
              checked={draft.attach}
              onCheckedChange={(v) => update({ attach: v === true })}
              className="mt-0.5"
            />
            <label htmlFor={`${id}-attach`} className="flex flex-col gap-0.5 text-sm">
              <span>{copy.attach}</span>
              <span className="text-xs text-muted-foreground">{copy.attachHint}</span>
            </label>
          </div>
          {draft.attach && (
            <Collapsible className="pl-6">
              <CollapsibleTrigger className="group inline-flex items-center gap-1 text-xs text-highlight hover:underline">
                <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
                {copy.showSent}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <TechPreview tech={tech} labels={copy.techLabels} />
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-sm text-destructive">{copy.errors[error]}</p>}

      <div>
        <Button type="submit" disabled={state === 'sending'}>
          {state === 'sending' ? copy.sending : copy.send}
        </Button>
      </div>
    </form>
  );
}
