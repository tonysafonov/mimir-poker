import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Maximize2, Minimize2 } from 'lucide-react';
import { liveDemo } from '../demo/mode';
import { MISS_MESSAGE } from '../demo/messages';
import { LANG, tr } from '../i18n';

/** The app is laid out for a desktop window: narrower frames render it at this width, scaled. */
const APP_WIDTH = 1240;

interface Props {
  /** The screen the frame opens on (`demo.html?screen=`). */
  screen: string;
  /** Still picture for phones (`public/demo/`), where the scaled app is too small to use. */
  still: string;
  alt: string;
  /** Frame height at full scale, in CSS px. */
  height?: number;
  /** What to try on this screen: shown left of the frame's buttons. */
  caption?: ReactNode;
}

/** The demo's address: the screen and the landing's language (the app has Russian). */
const demoUrl = (screen: string) => `/demo.html?screen=${encodeURIComponent(screen)}${LANG === 'ru' ? '&lang=ru' : ''}`;

const toolClass =
  'inline-flex h-9 shrink-0 items-center gap-2 rounded-control border border-border bg-surface-raised/80 px-3.5 text-sm font-medium text-foreground transition-colors duration-(--motion-fast) hover:border-highlight/50 hover:bg-overlay-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * One showcase: the real app in an iframe (demo.html) on responses recorded from the simulated 20k-hand
 * sample, opened on `screen`. Wide frames show it unscaled; Full screen gives it the whole display;
 * phones get the still. Loads when scrolled near.
 */
export default function ShowcaseFrame({ screen, still, alt, height = 860, caption }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(APP_WIDTH);
  const [offPath, setOffPath] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [full, setFull] = useState(false);
  const phone = width < 640;
  const url = demoUrl(screen);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === MISS_MESSAGE) {
        setOffPath(true);
      }
    };
    const onFull = () => setFull(document.fullscreenElement === stage.current);
    window.addEventListener('message', onMessage);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.();
  };
  const canFull = typeof document !== 'undefined' && document.fullscreenEnabled;

  const scale = full ? 1 : Math.min(1, width / APP_WIDTH);

  return (
    <div ref={box} className="flex flex-col gap-2">
      {phone ? (
        <>
          {/* Full size in a tab of its own, where a pinch zooms in: the desktop screen is small here */}
          <a href={still} target="_blank" rel="noopener" className="block">
            <img src={still} alt={alt} loading="lazy" className="w-full rounded-card border border-border-subtle" />
          </a>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-1">
            <div className="min-w-0 max-w-3xl text-sm text-muted-foreground">{caption}</div>
            <div className="flex items-center gap-2">
              {canFull && (
                <button type="button" onClick={toggleFull} data-demo-screen={screen} className={toolClass}>
                  <Maximize2 className="size-4 text-highlight" aria-hidden />
                  {tr('Full screen', 'На весь экран')}
                </button>
              )}
              <a href={url} target="_blank" rel="noopener" className={toolClass}>
                <ExternalLink className="size-4 text-highlight" aria-hidden />
                {tr('Open in a new tab', 'Открыть в новой вкладке')}
              </a>
            </div>
          </div>
          <div
            ref={stage}
            className="tour-frame relative overflow-hidden rounded-card bg-background"
            style={{ height: full ? '100vh' : height * scale }}
          >
            {/* The still until the app has booted, so the frame is never an empty box */}
            <img src={still} alt="" aria-hidden className="absolute inset-0 size-full object-cover object-top" draggable={false} />
            <iframe
              ref={frame}
              onLoad={() => setLoaded(true)}
              src={url}
              title={alt}
              loading="lazy"
              className={`absolute left-0 top-0 origin-top-left border-0 transition-opacity duration-(--motion-base) ${loaded ? 'opacity-100' : 'opacity-0'}`}
              style={{
                width: scale < 1 ? APP_WIDTH : '100%',
                height: full ? '100%' : height,
                transform: scale < 1 ? `scale(${scale})` : undefined,
              }}
            />
            {full && (
              <button type="button" onClick={toggleFull} className={`${toolClass} absolute right-3 bottom-10 bg-surface-raised/90 text-foreground`}>
                <Minimize2 className="size-4 text-highlight" aria-hidden />
                {tr('Exit full screen', 'Выйти из полного экрана')}
              </button>
            )}
          </div>
        </>
      )}
      <p className="text-center text-xs text-subtle-foreground">
        {phone
          ? tr('Tap the picture to see it full size. On a computer this is the live app.', 'Нажми на снимок, чтобы увеличить. На компьютере здесь работает полное демо.')
          : liveDemo
            ? tr('Fictional cash hands only. Imports and external connections are off.', 'Только учебные кэш-раздачи. Импорт и внешние подключения отключены.')
          : offPath
            ? tr(
                'Some views are missing from the recording. The demo may show a broader sample instead.',
                'В демо записаны не все варианты. Иногда вы увидите более широкую выборку.',
              )
            : tr('Changes aren’t saved in the demo.', 'Изменения в демо не сохраняются.')}
      </p>
    </div>
  );
}
