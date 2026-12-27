import { useRef, type PointerEvent } from 'react';
import { Check } from 'lucide-react';
import { MimirMark } from '@/components/brand/MimirMark';
import SourceButtons from './SourceButtons';
import { LANG, tr } from '../i18n';

/** Home on the simulated 20k-hand sample: demo.html?screen=/home, 1440x900 at 2x (see LandingApp). */
const HOME_STILL = LANG === 'ru' ? '/demo/home-ru.webp' : '/demo/home.webp';

const PROOFS = [
  tr('Stat definitions and the hands behind them', 'Определения статов и раздачи, по которым они рассчитаны'),
  tr('Hand2Note 4 hands and exported files', 'Раздачи из Hand2Note 4 и экспортированных файлов'),
  tr('No account required', 'Аккаунт не нужен'),
];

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
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-14 pb-20 sm:px-8 lg:grid-cols-12 lg:gap-8 lg:pt-20 lg:pb-28">
        <div className="flex flex-col gap-7 lg:col-span-6">
          <p className="text-sm font-medium text-highlight">
            {tr('Early alpha · Source only', 'Ранняя альфа · Только из исходников')} · v{__APP_VERSION__}
          </p>
          <h1 className="brand-display hero-title">{tr('Stop paying to see your own hands.', 'Хватит платить, чтобы смотреть свои раздачи.')}</h1>
          <p className="brand-lede">
            {tr(
              'A free, open-source poker tracker for reviewing sessions on your computer. Replay a hand or open a stat to see which decisions counted.',
              'Бесплатный покерный трекер с открытым кодом для разбора сессий на компьютере. Пересмотрите раздачу или откройте стат и проверьте, какие решения в него вошли.',
            )}
          </p>
          <SourceButtons />
          <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {PROOFS.map((p) => (
              <li key={p} className="flex items-center gap-2">
                <Check className="size-4 shrink-0 text-highlight" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-6" onPointerMove={onMove} onPointerLeave={onLeave}>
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
            <figcaption className="mt-4 text-center text-xs text-subtle-foreground">
              {tr(
                'Home, with 20,000 fictional hands. A losing month still has a best session.',
                'Главная на примере 20 000 вымышленных раздач. И у минусового месяца есть лучшая сессия.',
              )}
            </figcaption>
          </div>
        </div>
      </div>
    </section>
  );
}
