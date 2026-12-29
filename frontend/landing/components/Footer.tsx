import { DISCUSSIONS_URL, ISSUES_URL, TELEGRAM_CHANNEL_URL } from '@/lib/community';
import { REPO_URL } from '@/lib/electron';
import { DOCS_URL, LANG, STATS_URL, tr } from '../i18n';

declare const __LANDING_SOURCE__: string;

/** External links open in a new tab; `#feedback` is this page's feedback section. Venues that don't exist yet (lib/community.ts) are left out. */
const LINKS = [
  { href: STATS_URL[LANG], label: 'Mimir Open Stats', external: false },
  { href: DOCS_URL[LANG], label: tr('Documentation', 'Документация'), external: false },
  { href: '#feedback', label: tr('Feedback', 'Обратная связь'), external: false },
  { href: tr('/privacy.html', '/privacy-ru.html'), label: tr('Privacy', 'Конфиденциальность'), external: false },
  ...(TELEGRAM_CHANNEL_URL ? [{ href: TELEGRAM_CHANNEL_URL, label: 'Telegram', external: true }] : []),
  { href: __LANDING_SOURCE__, label: tr('Source code', 'Исходный код'), external: true },
  { href: import.meta.env.PROD ? '/NOTICE.txt' : `${REPO_URL}/blob/HEAD/NOTICE`, label: tr('Notices', 'Уведомления'), external: true },
  ...(import.meta.env.PROD ? [{ href: '/THIRD-PARTY-LICENSES.txt', label: tr('Third-party licenses', 'Сторонние лицензии'), external: true }] : []),
  ...(DISCUSSIONS_URL ? [{ href: DISCUSSIONS_URL, label: tr('Discussions', 'Обсуждения'), external: true }] : []),
  { href: ISSUES_URL, label: tr('Issues', 'Задачи'), external: true },
  { href: `${REPO_URL}/blob/HEAD/SECURITY.md`, label: tr('Security', 'Безопасность'), external: true },
];

export default function Footer() {
  return (
    <footer className="border-t border-border-subtle">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 text-sm text-muted-foreground sm:flex-row sm:px-8">
        <span>
          Mimir Poker · <a href={import.meta.env.PROD ? '/LICENSE.txt' : `${REPO_URL}/blob/HEAD/LICENSE`} className="hover:text-foreground">AGPL-3.0-only</a> ·{' '}
          {tr('Not affiliated with Hand2Note, PokerTracker or Holdem Manager', 'Не связан с Hand2Note, PokerTracker и Holdem Manager')}
        </span>
        <ul className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          {LINKS.map((l) => (
            <li key={l.label}>
              <a
                href={l.href}
                {...(l.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                className="transition-colors hover:text-foreground"
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
