import { useState } from 'react';
import { PlayingCard } from '@/components/hands/replayer/Cards';
import HandDrawer from '@/components/hands/HandDrawer';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { bb, pct } from '@/lib/format';
import { t } from '@/lib/i18n';
import { actionName, handClass } from '@/lib/training/exercise';
import type { Attempt, Chart, Decision, Seat, Weights } from '@/lib/training/study';

export function Mix({ weights }: { weights: Weights }) {
  return <span className="tabular-nums">{t('Fold')} {pct(weights.fold * 100)} · {t('Call')} {pct(weights.call * 100)} · {t('Raise')} {pct(weights.raise * 100)}</span>;
}

// Unmount this control outside presentation mode. Every new presentation starts concealed.
function ConcealedCards({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  return shown ? children : <Button size="sm" variant="outline" onClick={() => setShown(true)}>{t('Show cards')}</Button>;
}

interface Props {
  decision: Decision; position: Seat; playerId: number; question: string; chart?: Chart | null;
  presentation: boolean; onNext?: () => void; busy?: boolean;
  onAnswer?: (fields: Pick<Attempt, 'choice' | 'note' | 'repeat'>) => (Promise<void>);
}

/** Render the prompt from the decision prefix alone. The drawer is mounted only on request after answering. */
export default function DecisionCard({ decision: d, position, playerId, question, chart, presentation, onNext, onAnswer, busy }: Props) {
  const [choice, setChoice] = useState<Attempt['choice'] | null>(null);
  const [note, setNote] = useState('');
  const [repeat, setRepeat] = useState(false);
  const cards = d.cards
    ? <div className="flex gap-1">{d.cards.map(card => <PlayingCard key={card} card={card} size="board" />)}</div>
    : t('Unknown cards');
  const [open, setOpen] = useState(false);
  const cell = chart?.cells[handClass(d.cards) ?? ''];
  const answer = async (value: Attempt['choice']) => {
    try {
      await onAnswer?.({ choice: value, repeat: repeat || value === 'unsure', note: note.trim() });
      setChoice(value);
    } catch {
      // The journal shows the error and keeps the answer editable.
    }
  };
  return (
    <article className="brand-panel flex min-w-0 flex-col items-start gap-3 p-4">
      <h3 className="text-base font-medium wrap-anywhere">{question}</h3>
      <p className="text-sm text-muted-foreground">
        {d.opener ? t('{seat} opens to {size} bb. Everyone else folds to you.', { seat: d.opener, size: bb(d.open_bb!) })
          : t('No one has entered the pot.')}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {presentation ? <ConcealedCards>{cards}</ConcealedCards> : cards}
        <div>
          <p className="font-medium">{position} · {bb(d.stack_bb)} bb</p>
          {d.opener && <p className="text-xs text-muted-foreground">{d.opener} · {bb(d.opener_stack_bb ?? 0)} bb · {t('Effective stack')} {bb(d.effective_stack_bb)} bb</p>}
        </div>
      </div>
      {!choice ? (
        <>
          {onAnswer && (
            <>
              {!presentation && <Textarea value={note} rows={2} maxLength={1000} disabled={busy} onChange={e => setNote(e.target.value)}
                aria-label={t('Private reasoning and follow-up')} placeholder={t('Private reasoning and follow-up')} />}
              <label className="flex items-center gap-2"><Checkbox checked={repeat} onCheckedChange={v => setRepeat(v === true)} />{t('Review again')}</label>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {(['fold', 'call', 'raise', 'unsure'] as const).map(value => (
              <Button key={value} variant="outline" disabled={busy || !d.cards && value !== 'unsure' || value === 'raise' && !d.can_raise}
                onClick={() => void answer(value)}>{actionName(value)}</Button>
            ))}
            {onNext && <Button variant="ghost" disabled={busy} onClick={onNext}>{t('Skip')}</Button>}
          </div>
          {onAnswer && <p className="text-xs text-muted-foreground">{t('Unsure adds this decision to your review queue.')}</p>}
        </>
      ) : (
        <div className="flex flex-col gap-2" aria-live="polite">
          <p>{t('Your answer')} · <strong>{actionName(choice)}</strong></p>
          <p>{t('Recorded play')} · {actionName(d.action)}</p>
          {cell && <p>{t('Your chart')} · {chart?.revision} · <Mix weights={cell} /></p>}
          <p className="text-xs text-muted-foreground">{t('The recorded action is not a grade.')}</p>
          <div className="flex flex-wrap gap-2">
            {onNext && <Button onClick={onNext}>{t('Next')}</Button>}
            {!presentation && <Button variant="outline" onClick={() => setOpen(true)}>{t('Replay hand')}</Button>}
          </div>
          {!presentation && open && (
            <HandDrawer handId={d.hand_id} playerId={playerId} onClose={() => setOpen(false)} onPrev={() => setOpen(false)} onNext={() => setOpen(false)} />
          )}
        </div>
      )}
    </article>
  );
}
