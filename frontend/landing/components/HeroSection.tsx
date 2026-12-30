import { useRef, type PointerEvent } from 'react';
import { MimirMark } from '@/components/brand/MimirMark';
import SourceButtons from './SourceButtons';
import { LANG, tr } from '../i18n';

/** Home on the simulated 20k-hand sample: demo.html?screen=/home, 1440x900 at 2x (see LandingApp). */
const HOME_STILL = LANG === 'ru' ? '/demo/home-ru.webp' : '/demo/home.webp';

/**
 * The product first: Home dealt onto the night like a card (the page's one authored moment), the
 * offer and the source link beside it. The frame leans toward the pointer a little; reduced motion
 * keeps it still.
 */
export default function HeroSection() {
  const frame = useRef<HTMLDivElement>(null);

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = frame.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty('--lean-x', `${Math.round(-y * 400) / 100}deg`);
    el.style.setProperty('--lean-y', `${Math.round(x * 600) / 100}deg`);
  };
  const onLeave = () => {
    frame.current?.style.removeProperty('--lean-x');
    frame.current?.style.removeProperty('--lean-y');
  };

  return (
    <section id="top" className="relative overflow-hidden">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-14 pb-20 sm:px-8 md:grid-cols-12 lg:gap-8 lg:pt-20 lg:pb-20">
        <div className="flex flex-col gap-5 md:col-span-6">
          <p className="text-sm font-medium text-highlight">{tr('Alpha', 'Альфа')} · v{__APP_VERSION__}</p>
          <h1 className="brand-display hero-title">Mimir Poker</h1>
          <p className="max-w-md text-xl leading-tight font-semibold tracking-tight sm:text-2xl">
            {tr('A free, open-source poker tracker.', 'Бесплатный покерный трекер с открытым исходным кодом.')}
          </p>
          <p className="brand-lede">
            {tr('Review sessions, dig into your stats and work on your game. Your hands stay on your computer.',
              'Разбирай сессии, смотри статистику, работай над игрой. Раздачи хранятся у тебя на компьютере.')}
          </p>
          <SourceButtons />
          <p className="text-sm text-subtle-foreground">{tr('No account or subscription', 'Без регистрации и подписки')} · Windows, macOS, Linux</p>
        </div>

        <div className="md:col-span-6" onPointerMove={onMove} onPointerLeave={onLeave}>
          <div ref={frame} className="hero-stage lg:-mr-12 xl:-mr-24">
            <figure className="hero-frame">
              <div className="flex h-8 items-center gap-2 border-b border-border-subtle bg-surface-sunken px-3 text-xs text-subtle-foreground">
                <MimirMark className="size-3.5" />
                <span>Mimir Poker · {tr('Home', 'Главная')}</span>
              </div>
              <img
                src={HOME_STILL}
                alt={tr(
                  'Mimir Poker’s Home screen: the player card, the career curve, record hands, the best session and badges',
                  'Главная Mimir Poker: карточка игрока, график карьеры, рекордные раздачи, лучшая сессия и значки',
                )}
                width={1440}
                height={900}
                className="block w-full"
                fetchPriority="high"
                draggable={false}
              />
              <div className="hero-sweep" aria-hidden />
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
