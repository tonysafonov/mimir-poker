import { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { installLocale } from '@/lib/i18n';
import { LANG, tr } from '../i18n';
import { loadTour, type TourData } from './tourData';
import RiverReplay from './RiverReplay';
import ShowcaseFrame from './ShowcaseFrame';
import { useIsMobile } from '@/hooks/use-mobile';
import { liveDemo } from '../demo/mode';
import StatsSection from './StatsSection';

export default function TourSection() {
  const mobile = useIsMobile();
  const [showHand, setShowHand] = useState(false);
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
    setShowHand(!mobile);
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
      </div>
      {/* Keep the tracker mounted while inspecting a hand, including the current filters. */}
      {!mobile && <div id="tour-panel" inert={showHand}
        className={showHand ? 'invisible absolute inset-x-0 top-0 h-0 overflow-hidden' : 'mx-auto w-[94%] max-w-[1440px]'}>
        <ShowcaseFrame screen="/review" still={tr('/demo/review.webp', '/demo/review-ru.webp')}
          caption={liveDemo ? tr('20,000 sample hands. Changes last until you reload.', '20 000 учебных рук. Изменения сбросятся при перезагрузке.') : tr('Explore the sample database. Some filters and actions are limited.', 'Это учебная база. Часть фильтров и действий недоступна.')}
          alt={tr('Mimir Poker demo', 'Демо Mimir Poker')} />
      </div>}
      {(mobile || showHand) && <div className="landing-width">
        {!mobile && <button className="landing-link mb-4" onClick={() => setShowHand(false)}>
          <ArrowLeft size={16} />{tr('Back to the tracker', 'Вернуться в трекер')}
        </button>}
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
