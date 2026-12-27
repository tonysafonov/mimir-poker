import { useState } from 'react';
import { cn } from '@/lib/utils';
import { TOUR } from '../demo/messages';
import ShowcaseFrame from './ShowcaseFrame';
import { LANG, tr } from '../i18n';

/** The phone still in the page's language: public/demo/<name>.webp, Russian ones as <name>-ru.webp. */
const still = (src: string) => (LANG === 'ru' ? src.replace(/\.webp$/, '-ru.webp') : src);

/** Russian tab labels and hints, by tour path (demo/messages.ts keeps the English). */
const RU: Record<string, { label: string; hint: string }> = {
  '/home': { label: 'Главная', hint: 'Ваша карьера на одном экране: карточка игрока, график, рекордные раздачи и значки. Нажмите на рекордную раздачу, чтобы её повторить.' },
  '/explore/stats': { label: 'Статистика', hint: 'Подробности открываются только для статов по действиям. Нажмите на значение 3-Bet, чтобы увидеть раздачи, которые вошли в расчёт.' },
  '/explore/spots': { label: 'Споты', hint: 'Каждый спот колонками: банк, расклад, затем ваш ход и их ответ на каждой улице. Нажмите на строку, чтобы открыть следующую колонку и её панель.' },
  '/review': { label: 'Разбор', hint: 'Каждая сессия с результатом, раздачами, на которые стоит взглянуть, статами и графиком. Нажмите на сессию, чтобы открыть её.' },
};
const label = (path: string, en: string) => tr(en, RU[path]?.label ?? en);
const hint = (path: string, en: string) => tr(en, RU[path]?.hint ?? en);

/** One live frame of the real app with a tab per screen; a tab reloads the frame on its screen. */
export default function TourSection() {
  const [active, setActive] = useState(0);
  const stop = TOUR[active];

  return (
    <div className="flex flex-col">
      <section id="tour" aria-labelledby="tour-title" className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-5 sm:px-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex max-w-2xl flex-col gap-4">
            <h2 id="tour-title" className="brand-title">{tr('Explore the demo.', 'Посмотрите, как работает трекер.')}</h2>
            <p className="brand-lede">
              {tr(
                'Explore four screens with results recorded from 20,000 fictional hands. Changes reset when the demo restarts. Feedback is disabled in the demo.',
                'Четыре экрана с результатами расчётов по 20 000 вымышленных раздач. При перезапуске демо изменения сбрасываются. Отправка отзывов в демо отключена.',
              )}
            </p>
          </div>
          <div role="tablist" aria-label={tr('Screens', 'Экраны')} className="flex shrink-0 flex-wrap gap-1 rounded-control border border-border-subtle bg-surface-sunken/70 p-1">
            {TOUR.map((s, i) => (
              <button
                key={s.path}
                type="button"
                role="tab"
                data-demo-screen={s.path}
                aria-selected={i === active}
                aria-controls="tour-panel"
                onClick={() => setActive(i)}
                className={cn(
                  'h-8 rounded-cell px-3.5 text-sm font-medium transition-colors duration-(--motion-fast) focus-visible:outline-2 focus-visible:outline-ring',
                  i === active ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label(s.path, s.label)}
              </button>
            ))}
          </div>
        </div>
      </section>
      <div id="tour-panel" role="tabpanel" aria-labelledby="tour-title" className="mx-auto mt-8 w-full max-w-[1600px] px-5 sm:px-8">
        <ShowcaseFrame
          key={stop.path}
          screen={stop.path}
          still={still(stop.still)}
          alt={`Mimir Poker: ${label(stop.path, stop.label)}`}
          caption={hint(stop.path, stop.hint)}
        />
      </div>
    </div>
  );
}
