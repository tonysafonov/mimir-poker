import { Github, Send } from 'lucide-react';
import { MimirMark } from '@/components/brand/MimirMark';
import { TELEGRAM_CHANNEL_URL } from '@/lib/community';
import { REPO_URL } from '@/lib/electron';
import { cn } from '@/lib/utils';
import { DOCS_URL, LANG, PAGE_URL, STATS_URL, tr, type Lang } from '../i18n';

const LINKS = [
  { href: STATS_URL[LANG], label: 'Open Stats' },
  { href: '#migrate', label: tr('Switch', 'Переезд') },
  { href: '#tour', label: tr('Live demo', 'Демо') },
  { href: '#feedback', label: tr('Feedback', 'Обратная связь') },
  { href: '#local', label: tr('Open source', 'Открытый код') },
];

const LANGS: Lang[] = ['en', 'ru'];

export default function Nav() {
  return (
    <header className="sticky top-0 z-(--z-sticky) border-b border-border-subtle bg-background/70 backdrop-blur-md">
      <nav aria-label={tr('Main', 'Главное меню')} className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-3 sm:gap-6 sm:px-8">
        <a href={`${PAGE_URL[LANG]}#top`} className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <MimirMark className="size-6" />
          <span className="max-[370px]:sr-only">Mimir <span className="text-primary">Poker</span></span>
        </a>
        <ul className="ml-auto hidden items-center gap-4 text-sm text-muted-foreground lg:flex xl:gap-6">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href} className="transition-colors duration-(--motion-fast) hover:text-foreground">{l.label}</a>
            </li>
          ))}
        </ul>
        <div className="ml-auto flex items-center gap-1 sm:gap-2 lg:ml-0">
          <a href={DOCS_URL[LANG]} className="px-1 py-2 text-sm font-medium hover:text-highlight">
            {tr('Docs', 'Справка')}
          </a>
          <div className="flex items-center text-xs font-medium" aria-label={tr('Language', 'Язык')}>
            {LANGS.map((l) => (
              <a
                key={l}
                href={PAGE_URL[l]}
                hrefLang={l}
                lang={l}
                aria-current={l === LANG ? 'page' : undefined}
                className={cn(
                  'grid h-9 place-items-center rounded-control px-2 uppercase transition-colors',
                  l === LANG ? 'text-foreground' : 'text-subtle-foreground hover:text-foreground',
                )}
              >
                {l}
              </a>
            ))}
          </div>
          {TELEGRAM_CHANNEL_URL && (
            <a
              href={TELEGRAM_CHANNEL_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={tr('Telegram channel', 'Канал в Telegram')}
              className="hidden size-9 sm:grid place-items-center rounded-control text-muted-foreground transition-colors hover:bg-overlay-hover hover:text-foreground"
            >
              <Send className="size-4.5" aria-hidden />
            </a>
          )}
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={tr('Source code on GitHub', 'Исходный код на GitHub')}
            className="hidden size-9 sm:grid place-items-center rounded-control text-muted-foreground transition-colors hover:bg-overlay-hover hover:text-foreground"
          >
            <Github className="size-4.5" aria-hidden />
          </a>
          <a
            href="#start"
            className="inline-flex h-9 items-center rounded-control border border-border px-3.5 text-sm font-medium transition-colors hover:bg-overlay-hover"
          >
            {tr('Start', 'Запуск')}
          </a>
        </div>
      </nav>
    </header>
  );
}
