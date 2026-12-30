import { useMemo, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react';
import type { HandDetail } from '@/lib/api';
import PokerTable from '@/components/hands/replayer/PokerTable';
import { cardsText, eventCaption, seatActionText } from '@/components/hands/replayer/replayText';
import { buildSnapshots, useReplayerState } from '@/components/hands/replayer/useReplayerState';
import { tr } from '../i18n';
import { example } from './tourData';

const choices = { fold: tr('Fold', 'Фолд'), call: tr('Call', 'Колл'), raise: tr('Raise', 'Рейз') };

export default function RiverReplay({ hand, index, count, fromStats, onNext }: {
  hand: HandDetail; index: number; count: number; fromStats: boolean; onNext: () => void;
}) {
  const { hero, betIndex } = example(hand);
  const { decision, preflop } = useMemo(() => {
    const steps = buildSnapshots(hand);
    return {
      decision: steps.findIndex(s => s.street === 'river' && s.event.kind === 'action' && s.event.action.verb === 'bet'),
      preflop: steps.findIndex(s => s.street === 'preflop' && s.event.kind === 'action' && s.event.isHero),
    };
  }, [hand]);
  const replay = useReplayerState(hand, { initialStep: fromStats ? preflop : decision });
  const { current, currentStep, snapshots, isPlaying } = replay;
  const [pick, setPick] = useState<string>();
  const format = { showBb: true, bbAmount: hand.bb_amount };
  const last = snapshots.length - 1;
  const atDecision = currentStep === decision && !isPlaying;
  const response = snapshots[decision + 1].event;
  const answer = response.kind === 'action' ? seatActionText(response.action, format) : '';
  function seek(step: number) {
    replay.pause();
    replay.goToStep(step);
  }

  return <div className="brand-panel landing-table">
    <div className="min-w-0">
      <PokerTable snapshot={current} format={format} />
      <div className="my-2 text-center text-sm tabular-nums" aria-live="polite">
        {currentStep === last ? tr('Hero’s result', 'Результат героя') + ' · ' + (hero.won_bb > 0 ? '+' : '') + hero.won_bb + ' bb'
          : eventCaption(current.event, format)}
      </div>
      <div className="replay-controls">
        <button aria-label={tr('Restart', 'В начало')} onClick={() => seek(0)}><RotateCcw size={16} /></button>
        <button aria-label={tr('Previous action', 'Шаг назад')} disabled={!currentStep} onClick={() => seek(currentStep - 1)}><ChevronLeft /></button>
        <button aria-label={isPlaying ? tr('Pause', 'Пауза') : tr('Play', 'Играть')} className="replay-play" onClick={replay.togglePlay}>
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button aria-label={tr('Next action', 'Шаг вперёд')} disabled={currentStep === last} onClick={() => seek(currentStep + 1)}><ChevronRight /></button>
        <input type="range" aria-label={tr('Hand timeline', 'Ход раздачи')} min={0} max={last} value={currentStep}
          onChange={e => seek(Number(e.target.value))} className="min-w-0 flex-1 accent-primary" />
      </div>
    </div>
    <div className="river-copy">
      <div className="text-sm font-medium text-highlight">{tr('Hand', 'Раздача')} {index + 1}/{count} · {hand.stakes} · {hero.position}</div>
      <h3 className="text-2xl font-semibold tracking-tight">{atDecision ? tr('Your move', 'Как бы ты сыграл?') :
        currentStep === preflop ? tr('What counted', 'Что попало в стат') :
        currentStep > decision ? tr('How it played out', 'Как сыграл герой') : tr('Earlier in the hand', 'До решения на ривере')}</h3>
      <div className="text-muted-foreground" aria-live="polite">
        {atDecision ? <>{tr('You hold', 'У тебя')} <strong className="text-foreground">{cardsText([hero.card1!, hero.card2!])}</strong>. {tr('The river bet is', 'На ривере соперник ставит')} {hand.actions[betIndex].amount_bb} bb.</>
          : currentStep > decision ? <>{pick && <>{tr('Your choice', 'Твой выбор')} — {pick.toLowerCase()}. </>}{tr('Hero’s choice', 'Выбор героя')} — {answer.toLowerCase()}.</>
            : tr('Step through the hand or jump to the river bet.', 'Листай действия или сразу перейди к ставке на ривере.')}
      </div>
      {atDecision ? <div className="river-choices">
        {Object.values(choices).map(label => <button key={label} onClick={() => {
          setPick(label);
          replay.goToStep(decision + 1);
          replay.play();
        }}>{label}</button>)}
      </div> : <button className="landing-link" onClick={() => { setPick(undefined); seek(decision); }}>
        <RotateCcw size={15} />{currentStep < decision ? tr('Jump to the river', 'Перейти к риверу') : tr('Back to the decision', 'Вернуться к решению')}
      </button>}
      <button className="landing-link" onClick={onNext}>{tr('Next hand', 'Следующая раздача')} <ArrowRight size={16} /></button>
    </div>
  </div>;
}
