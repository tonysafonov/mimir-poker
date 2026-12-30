import { pct } from '@/lib/format';
import { useState } from 'react';
import { ArrowRight, Play } from 'lucide-react';
import { cardsText } from '@/components/hands/replayer/replayText';
import { PlayingCard } from '@/components/hands/replayer/Cards';
import { LANG, STATS_URL, tr } from '../i18n';
import { example, metrics, samples, type Metric, type TourData } from './tourData';

const names = { three_bet: tr('3-Bet', '3-бет'), vpip: 'VPIP', pfr: 'PFR' };
const paths = { three_bet: '3bet', vpip: 'vpip', pfr: 'pfr' };
const descriptions = {
  three_bet: tr('How often you made the first re-raise before the flop, including squeezes.',
    'Как часто ты делал первый ререйз на префлопе. Сквизы тоже считаются.'),
  vpip: tr('How often you voluntarily put money in preflop. Posting a blind alone doesn’t count.',
    'Как часто ты добровольно вкладывал деньги в банк на префлопе. Поставить обязательный блайнд не считается.'),
  pfr: tr('How often you raised preflop. A decision where raising was impossible is left out.',
    'Как часто ты повышал ставку на префлопе. Если повысить было нельзя, решение не входит в выборку.'),
};
const count = new Intl.NumberFormat(LANG === 'ru' ? 'ru-RU' : 'en-US', { useGrouping: true });

export default function StatsSection({ data, onOpen }: { data: TourData; onOpen: (i: number) => void }) {
  const [metric, setMetric] = useState<Metric>('three_bet');
  const { hits, opps } = data.stats[metric];
  // Lead with an example specific to the selected metric.
  const rows = samples(data.hands, metric);
  const first = rows.findIndex(hand => {
    const { raised, threeBet } = example(hand);
    return metric === 'three_bet' ? threeBet : metric === 'pfr' ? !threeBet : !raised;
  });
  return <section id="parity" className="landing-width landing-pair">
    <div className="landing-copy">
      <span className="text-sm font-medium text-highlight">Mimir Open Stats</span>
      <h2 className="brand-title">{tr('How did you get that number?', 'А как вы это считаете?')}</h2>
      <p className="brand-lede">{tr(
        'Pick a stat and open one of the hands behind it. In the app you can also see which hands didn’t count and why.',
        'Выбери стат и открой одну из раздач, которые в него попали. В трекере можно посмотреть и те, что не попали. И узнать почему.',
      )}</p>
      <a className="landing-link" href={STATS_URL[LANG] + '/' + paths[metric]}>
        {tr('How we count ', 'Как считаем ')}{names[metric]} <ArrowRight size={16} />
      </a>
    </div>
    <div className="brand-panel p-5 sm:p-7">
      <div className="river-choices">
        {metrics.map(m => <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{names[m]}</button>)}
      </div>
      <div aria-live="polite">
        <div className="mt-4 flex items-baseline gap-4 tabular-nums">
          <strong className="text-4xl tracking-tight">{pct(100 * hits / opps)}</strong>
          <span>{count.format(hits)} {tr('of', 'из')} {count.format(opps)}</span>
        </div>
        <p className="my-3 text-sm text-muted-foreground">{descriptions[metric]}</p>
      </div>
      {[...rows.slice(first), ...rows.slice(0, first)].slice(0, 3).map(hand => {
        const { hero, action, raised, threeBet } = example(hand);
        const cards = [hero.card1!, hero.card2!];
        return <a href="#tour" key={hand.id} className="sample-row" onClick={() => onOpen(data.hands.indexOf(hand))}>
          <span className="flex gap-1"><span className="sr-only">{cardsText(cards)}</span>
            {cards.map(card => <PlayingCard key={card} card={card} size="mini" />)}
          </span>
          <span>{hero.position}</span>
          <span>{threeBet ? names.three_bet : raised ? tr('Raise', 'Рейз') : tr('Call', 'Колл')} {action.amount_bb} bb</span>
          <Play size={15} aria-label={tr('Replay', 'Повтор')} />
        </a>;
      })}
    </div>
  </section>;
}
