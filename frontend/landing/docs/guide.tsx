/** @jsxRuntime classic */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ArrowRight, ArrowUpRight, BookMarked, ChartColumnBig, ChartNoAxesCombined, ChevronDown,
  ChevronRight, CircleHelp, Compass, DatabaseZap, FileText, Globe, GraduationCap, Layers,
  ListFilter, LockKeyhole, Menu, MessageSquareText, Monitor, Moon, Play, Plug, Rows3, Search,
  SlidersHorizontal, Sun, Target, Terminal, Upload, type LucideIcon,
} from 'lucide-react';
import { DOCS_URL, PAGE_URL, STATS_URL, type Lang } from '../i18n';
import { Example, Overview } from './overview';
import { gettingStarted, review } from './play';
import { terminology } from './terminology';
import { training } from './training';
import { connections, support } from './support';

export type Chapter = {
  title: string;
  topics: { id: string; title: string; body: React.ReactNode }[];
};

export type Guide = {
  ru: boolean;
  t: (en: string, ru: string) => string;
  file: (path: string) => string;
  demo: string;
  source: string;
};

const icons: Record<string, LucideIcon> = {
  start: Play, import: Upload, review: ListFilter, stats: ChartColumnBig, hands: Layers,
  spots: Target, results: ChartNoAxesCombined, study: SlidersHorizontal, practice: GraduationCap,
  charts: Rows3, coach: BookMarked, mcp: Plug, prompts: MessageSquareText, barrels: Layers, approval: LockKeyhole,
  troubleshooting: CircleHelp, backup: DatabaseZap, privacy: LockKeyhole, install: Terminal,
  desktop: Monitor, developers: FileText,
};

function chaptersFor(options: Guide) {
  const { t } = options;
  const start = gettingStarted(options);
  const help = support(options);
  const reference = terminology(options);
  const developerIds = ['install', 'desktop', 'developers'];
  const chapters = [
    { ...start, topics: start.topics.filter(topic => !developerIds.includes(topic.id)) },
    review(options), { ...training(options), title: t('Practice', 'Тренировки') },
    { ...connections(options), title: t('AI and MCP', 'ИИ и MCP') },
    { ...help, topics: help.topics.filter(topic => !developerIds.includes(topic.id)) },
    reference,
    {
      title: t('For developers', 'Разработчикам'),
      topics: [...start.topics, ...help.topics].filter(topic => developerIds.includes(topic.id)),
    },
  ];
  const labels: Record<string, string> = {
    cbet: t('Continuation bet', 'Контбет'), 'vs-cbet': t('Facing a c-bet', 'Ответ на контбет'),
    start: t('Demo and sample data', 'Демо и учебная база'), import: t('Import hands', 'Импорт раздач'),
    stats: t('Statistics', 'Статистика'), spots: t('Spots', 'Споты'), results: t('Results and field', 'Результаты и поле'),
    study: t('Big blind defence', 'Защита большого блайнда'), practice: t('First exercise', 'Первая тренировка'),
    charts: t('Charts', 'Чарты'), mcp: t('MCP setup', 'Настройка MCP'),
    barrels: t('Third barrel case study', 'Разбор третьего барреля'),
    prompts: t('Review prompts', 'Запросы для разбора'), approval: t('Permissions', 'Управление доступом'),
    troubleshooting: t('Troubleshooting', 'Решение проблем'), backup: t('Backups and updates', 'Копии и обновления'),
    privacy: t('Privacy', 'Приватность'), desktop: t('Desktop builds', 'Сборка приложения'),
    developers: t('API reference', 'Справочник API'),
  };
  const topics = chapters.flatMap(chapter => chapter.topics.map(topic => ({
    ...topic, group: chapter.title, label: labels[topic.id] ?? topic.title,
  })));
  return { chapters, reference, labels, topics };
}

function SearchDialog({ t, base }: Pick<Guide, 't'> & { base: string }) {
  const search = t('Search the docs', 'Поиск по документации');
  return <dialog aria-label={search} id="search">
    <div className="query">
      <Search size={19} />
      <input type="search" role="combobox" aria-label={search} aria-controls="hits" aria-expanded="true"
        aria-autocomplete="list" autoComplete="off" spellCheck={false}
        placeholder={t('Search guides, terms and formulas', 'Поиск по статьям, терминам и формулам')} />
      <button type="button">{t('Close', 'Закрыть')}</button>
    </div>
    <p role="status" className="search-state" hidden />
    <p role="status" hidden>{t('No matches. Try a shorter phrase or open a topic.', 'Совпадений нет. Сократите запрос или откройте тему.')}
      <span className="suggestions">
        <a href={base + '#cbet'}>{t('C-bet', 'Контбет')}</a>
        <a href={base + '#basics'}>VPIP / PFR</a>
        <a href={t(STATS_URL.en, STATS_URL.ru)}>{t('Stat formulas', 'Расчёт статов')}</a>
        <a href={base + '#mcp'}>MCP</a>
      </span></p>
    <div role="listbox" id="hits" aria-label={t('Results', 'Результаты поиска')} />
    <div className="hints">
      <span><kbd>↑ ↓</kbd> {t('Select', 'Выбрать')}</span>
      <span><kbd>Enter</kbd> {t('Open', 'Открыть')}</span>
      <span><kbd>Esc</kbd> {t('Close', 'Закрыть')}</span>
    </div>
  </dialog>;
}

export function guideOptions(lang: Lang, source: string) {
  const ru = lang === 'ru';
  const t = (english: string, russian: string) => ru ? russian : english;
  const revision = source.includes('/tree/') ? source.replace('/tree/', '/blob/') : source + '/blob/HEAD';
  const demo = '/demo.html?screen=/explore/stats' + t('', '&lang=ru');
  const options = { ru, t, source, file: (path: string) => revision + '/' + path, demo };
  return { ...options, ...chaptersFor(options) };
}

export function renderGuide(lang: Lang, source: string, version: string) {
  const { t, topics } = guideOptions(lang, source);
  const next: Record<string, string> = {
    start: 'import', import: 'review', review: 'hands', hands: 'stats', stats: 'spots', results: 'study',
    prompts: 'approval', approval: 'backup', backup: 'troubleshooting', privacy: 'home', showdown: 'home',
  };
  return renderToStaticMarkup(<DocsFrame lang={lang} source={source} version={version}>
    <Overview t={t} />
    {topics.map(({ id, title, group, body }, index) => {
      const after = topics.find(topic => topic.id === next[id]) ?? (next[id] ? undefined : topics[index + 1]);
      return <section key={id} id={id} tabIndex={-1} aria-labelledby={'title-' + id}>
        <div className="content">
          <div className="crumb"><a href="#home">{t('Overview', 'Обзор')}</a><ChevronRight size={15} />{group}</div>
          <h2 id={'title-' + id}><a href={'#' + id}>{title}</a></h2>
          {id === 'study' && <Example t={t} study />}
          <div className="body">{body}</div>
          <div className="next">
            {t('Next', 'Дальше')}
            <a className="see" href={'#' + (after?.id ?? 'home')}>{after?.label ?? t('Overview', 'Обзор')}<ArrowRight size={17} /></a>
          </div>
        </div>
      </section>;
    })}
    <nav id="toc" hidden aria-label={t('On this page', 'На этой странице')}>
      <strong>{t('On this page', 'На этой странице')}</strong><div />
    </nav>
  </DocsFrame>);
}

type Frame = { lang: Lang; source: string; version: string; statPath?: string; children: React.ReactNode };
export function DocsFrame({ lang, source, version, statPath, children }: Frame) {
  const options = guideOptions(lang, source);
  const { chapters, reference, labels, t, demo } = options;
  const stats = statPath !== undefined;
  const base = stats ? DOCS_URL[lang] : '';
  const other = lang === 'ru' ? 'en' : 'ru';
  const home = t('Overview', 'Обзор');
  const search = t('Search the docs', 'Поиск по документации');
  return <>
    <a className="skip" href="#guide">{t('Skip to the guide', 'К руководству')}</a>
    <header>
      <nav aria-label={t('Main', 'Главное меню')}>
        <button id="menu" type="button" aria-label={t('Contents', 'Содержание')} aria-expanded="false" aria-controls="contents">
          <Menu size={19} />
        </button>
        <a href={PAGE_URL[lang]} className="logo"><img src="/favicon.svg" alt="" width="29" height="29" />Mimir Poker</a>
        <a className="brand" href={DOCS_URL[lang]}>{t('Docs', 'Справка')}</a>
        <button type="button" className="find" aria-label={search} aria-haspopup="dialog" aria-controls="search"
          aria-keyshortcuts="Control+k Meta+k /" title={search + ' (/)'}>
          <Search size={17} /><span>{search}</span><kbd>Ctrl K</kbd>
        </button>
        <a className="try" href={demo} target="_blank" rel="noopener">{t('Demo', 'Демо')} <ArrowUpRight size={16} /></a>
        <a href={stats ? STATS_URL[other] + statPath : DOCS_URL[other]} hrefLang={other} lang={other} aria-label={t('Русский', 'English')}>
          <Globe size={16} />{other.toUpperCase()}
        </a>
        <button type="button" id="theme" aria-label={t('Dark mode', 'Тёмная тема')}>
          <Sun size={17} /><Moon size={17} />
        </button>
      </nav>
    </header>
    <div className="layout">
      <nav id="contents" aria-label={t('Contents', 'Содержание')}>
        {chapters.map(({ title, topics }, index) => {
          const links = topics.map(({ id, title }) => {
            const Icon = icons[id] ?? Rows3;
            return <a key={id} href={base + '#' + id}><Icon size={16} />{labels[id] ?? title}</a>;
          });
          if (chapters[index] === reference) return <div className="reference" key={title}>
            <h2>{t('Reference', 'Справочник')}</h2>
            <details open>
              <summary><BookMarked size={16} />{title}<ChevronDown size={15} /></summary>
              {links}
            </details>
            <a href={STATS_URL[lang]} aria-current={stats ? 'location' : undefined}><Rows3 size={16} />{t('Stat calculations', 'Расчёт статов')}</a>
          </div>;
          if (index === chapters.length - 1) return <details key={title} open>
            <summary>{title}<ChevronDown size={15} /></summary>{links}
          </details>;
          return <div key={title}>
            <h2>{title}</h2>
            {index === 0 && <a href={base + '#home'}><Compass size={16} />{home}</a>}
            {links}
          </div>;
        })}
      </nav>
      <main id="guide" tabIndex={-1}>
        {children}
        <footer>
          <span>Mimir Poker {version} · {t('Source alpha', 'Альфа из исходников')}</span>
          <a href={base + '#install'}>{t('Run locally', 'Запуск')}</a>
          <a href={t('/privacy.html', '/privacy-ru.html')}>{t('Privacy', 'Конфиденциальность')}</a>
          <a href={source}>{t('Source code', 'Исходный код')}</a>
          <a href={options.file('LICENSE')}>AGPL-3.0-only</a>
          <a href="#guide">{t('Back to top', 'Наверх')} ↑</a>
        </footer>
      </main>
    </div>
    <SearchDialog t={t} base={base} />
  </>;
}
