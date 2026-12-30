import { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { installLocale } from '@/lib/i18n';
import { LANG, tr } from '../i18n';
import { loadTour, type TourData } from './tourData';
import RiverReplay from './RiverReplay';
import StatsSection from './StatsSection';

export default function TourSection() {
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
    select(prev => ({ index: i, revision: prev.revision + 1, fromStats: stats }));
  }

  return <>
    <section id="tour" className="landing-width">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="brand-title">{tr('Give it a spin', 'Вот, можешь потыкать')}</h2>
          <p className="mt-3 max-w-xl text-muted-foreground">{tr(
            'We played 20,000 fictional hands so you can try Mimir without importing your own.',
            'Мы сыграли 20 000 вымышленных раздач, чтобы тебе не пришлось загружать свои.',
          )}</p>
        </div>
        <a className="landing-link" href={'/demo.html?screen=/review&lang=' + LANG} target="_blank" rel="noopener noreferrer">
          {tr('Open full demo', 'Открыть полное демо')} <ArrowUpRight size={17} aria-hidden />
        </a>
      </div>
      {data ? <RiverReplay key={revision} fromStats={fromStats} hand={data.hands[index]} index={index} count={data.hands.length}
        onNext={() => openHand((index + 1) % data.hands.length)} /> :
        <div className="brand-panel grid min-h-96 place-items-center" role="status">
          {failed ? <button className="landing-link" onClick={() => { setFailed(false); retry(v => v + 1); }}>
            <RefreshCw size={16} />{tr('Could not load hands. Retry', 'Не удалось загрузить руки. Повторить')}
          </button> : tr('Dealing…', 'Раздаём карты…')}
        </div>}
    </section>
    {data && <StatsSection data={data} onOpen={i => openHand(i, true)} />}
  </>;
}
