import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { installLocale } from '@/lib/i18n';
import { LANG, tr } from '../i18n';
import { loadTour, type TourData } from './tourData';
import RiverReplay from './RiverReplay';
import ShowcaseFrame from './ShowcaseFrame';
import { TOUR } from '../demo/messages';
import StatsSection from './StatsSection';

const screens = [
  { path: '/review', name: tr('Review', 'Разбор'), tip: tr('Pick a session on the left to see its biggest pots.', 'Выбери сессию слева и посмотри самые крупные банки.') },
  { path: '/explore/stats', name: tr('Stats', 'Статистика'), tip: tr('Click the 3-Bet percentage to see the hands behind it.', 'Нажми на значение 3-бета, чтобы посмотреть раздачи.') },
  { path: '/explore/spots', name: tr('Spots', 'Споты'), tip: tr('Choose a pot type to follow the action street by street.', 'Выбери тип банка и посмотри, как развивалась игра по улицам.') },
  { path: '/home', name: tr('Home', 'Главная'), tip: tr('Open Biggest pot under record hands.', 'В разделе «Взлёты» открой самый большой банк.') },
];
const replay = tr('Replay', 'Реплеер');

export default function TourSection() {
  const [screen, setScreen] = useState(() => matchMedia('(max-width: 699px)').matches ? null : screens[0]);
  const still = TOUR.find(item => item.path === screen?.path)?.still;
  const [data, setData] = useState<TourData>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [{ index, revision, fromStats }, select] = useState({ index: 0, revision: 0, fromStats: false });

  useEffect(() => {
    const controller = new AbortController();
    const dictionary = LANG === 'ru' ? import('@/lib/i18n/ru') : null;
    Promise.all([loadTour(controller.signal), dictionary]).then(([result, ru]) => {
      if (controller.signal.aborted) return;
      if (ru) installLocale('ru', ru.default);
      setData(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  function openHand(i: number, stats = false) {
    setScreen(null);
    select(prev => ({ index: i, revision: prev.revision + 1, fromStats: stats }));
  }

  return <>
    <section id="tour">
      <div className="landing-width mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="brand-title">{tr('Give it a spin', 'Вот, можешь потыкать')}</h2>
          <p className="mt-3 max-w-xl text-muted-foreground">{tr(
            'We played 20,000 fictional hands so you can try Mimir without importing your own.',
            'Мы сыграли 20 000 вымышленных раздач, чтобы тебе не пришлось загружать свои.',
          )}</p>
        </div>
        <div className="demo-switch" role="group" aria-label={tr('Demo screens', 'Экраны демо')}>
          {screens.map(item => <button key={item.path} aria-pressed={screen === item} data-demo-screen={item.path}
            onClick={() => setScreen(item)}>{item.name}</button>)}
          <button aria-pressed={!screen} onClick={() => setScreen(null)}>{replay}</button>
        </div>
      </div>
      {screen && still ? <div id="tour-panel" className="mx-auto w-[94%] max-w-[1440px]">
        <ShowcaseFrame key={screen.path} screen={screen.path} caption={screen.tip}
          still={LANG === 'ru' ? still.replace('.webp', '-ru.webp') : still} alt={'Mimir Poker · ' + screen.name} />
      </div> : <div className="landing-width">
        {data ? <RiverReplay key={revision} fromStats={fromStats} hand={data.hands[index]} index={index} count={data.hands.length}
          onNext={() => openHand((index + 1) % data.hands.length)} /> :
          <div className="brand-panel grid min-h-96 place-items-center" role="status">
            {failed ? <button className="landing-link" onClick={() => { setFailed(false); retry(v => v + 1); }}>
              <RefreshCw size={16} />{tr('Could not load hands. Retry', 'Не удалось загрузить руки. Повторить')}
            </button> : tr('Dealing…', 'Раздаём карты…')}
          </div>}
      </div>}
    </section>
    {data && <StatsSection data={data} onOpen={i => openHand(i, true)} />}
  </>;
}
