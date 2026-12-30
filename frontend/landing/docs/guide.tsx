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
    review(options), reference, training(options),
    { ...connections(options), title: t('AI and MCP', 'ИИ и MCP') },
    { ...help, topics: help.topics.filter(topic => !developerIds.includes(topic.id)) },
    {
      title: t('Developers', 'Разработчикам'),
      topics: [...start.topics, ...help.topics].filter(topic => developerIds.includes(topic.id)),
    },
  ];
  const labels: Record<string, string> = {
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

function SearchDialog({ t }: Pick<Guide, 't'>) {
  const search = t('Search the docs', 'Поиск по документации');
  return <dialog aria-label={search} id="search">
    <div className="query">
      <Search size={19} />
      <input type="search" role="combobox" aria-label={search} aria-controls="hits" aria-expanded="true"
        aria-autocomplete="list" autoComplete="off" spellCheck={false}
        placeholder={t('Find a page or topic', 'Найти статью или тему')} />
      <button type="button">{t('Close', 'Закрыть')}</button>
    </div>
    <p role="status" hidden>{t('No matches. Try a shorter phrase or open a topic.', 'Совпадений нет. Сократите запрос или откройте тему.')}
      <span className="suggestions">
        <a href="#cbet">{t('C-bet', 'Контбет')}</a>
        <a href="#basics">VPIP / PFR</a>
        <a href={t(STATS_URL.en, STATS_URL.ru)}>Mimir Open Stats</a>
        <a href="#mcp">MCP</a>
      </span></p>
    <div role="listbox" id="hits" aria-label={t('Results', 'Результаты поиска')} />
    <div className="hints">
      <span><kbd>↑ ↓</kbd> {t('Select', 'Выбрать')}</span>
      <span><kbd>Enter</kbd> {t('Open', 'Открыть')}</span>
      <span><kbd>Esc</kbd> {t('Close', 'Закрыть')}</span>
    </div>
  </dialog>;
}

export function renderGuide(lang: Lang, source: string, version: string) {
  const ru = lang === 'ru';
  const other = ru ? 'en' : 'ru';
  const t = (english: string, russian: string) => ru ? russian : english;
  const revision = source.includes('/tree/') ? source.replace('/tree/', '/blob/') : source + '/blob/HEAD';
  const demo = '/demo.html?screen=/explore/stats' + t('', '&lang=ru');
  const options = { ru, t, source, file: (path: string) => revision + '/' + path, demo };
  const { chapters, reference, labels, topics } = chaptersFor(options);
  const home = t('Overview', 'Обзор');
  const search = t('Search the docs', 'Поиск по документации');
  const next: Record<string, string> = { review: 'hands', hands: 'practice' };

  return renderToStaticMarkup(<>
    <a className="skip" href="#guide">{t('Skip to the guide', 'К руководству')}</a>
    <header>
      <nav aria-label={t('Main', 'Главное меню')}>
        <button id="menu" type="button" aria-label={t('Contents', 'Содержание')} aria-expanded="false" aria-controls="contents">
          <Menu size={19} />
        </button>
        <a href={PAGE_URL[lang]} className="logo"><img src="/favicon.svg" alt="" width="29" height="29" />Mimir Poker</a>
        <a className="brand" href="#home">{t('Docs', 'Справочник')}</a>
        <button type="button" className="find" aria-label={search} aria-haspopup="dialog" aria-controls="search"
          aria-keyshortcuts="Control+k Meta+k /" title={search + ' (/)'}>
          <Search size={17} /><span>{search}</span><kbd>Ctrl K</kbd>
        </button>
        <a className="try" href={demo} target="_blank" rel="noopener">{t('Demo', 'Демо')} <ArrowUpRight size={16} /></a>
        <a href={DOCS_URL[other]} hrefLang={other} lang={other} aria-label={t('Русский', 'English')}>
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
            return <a key={id} href={'#' + id}><Icon size={16} />{labels[id] ?? title}</a>;
          });
          if (chapters[index] === reference) return <details key={title} open>
            <summary>{title}<ChevronDown size={15} /></summary>
            <a href={STATS_URL[lang]}><ChartColumnBig size={16} />Mimir Open Stats</a>
            {links}
          </details>;
          return <div key={title}>
            <h2>{title}</h2>
            {index === 0 && <a href="#home"><Compass size={16} />{home}</a>}
            {links}
          </div>;
        })}
      </nav>
      <main id="guide" tabIndex={-1}>
        <Overview t={t} />
        {topics.map(({ id, title, group, body }, index) => {
          const after = topics.find(topic => topic.id === next[id]) ?? topics[index + 1];
          return <section key={id} id={id} tabIndex={-1} aria-labelledby={'title-' + id}>
            <div className="content">
              <div className="crumb"><a href="#home">{home}</a><ChevronRight size={15} />{group}</div>
              <h2 id={'title-' + id}><a href={'#' + id}>{title}</a></h2>
              {id === 'study' && <Example t={t} study />}
              <div className="body">{body}</div>
              <div className="next">
                {t('Next', 'Дальше')}
                <a className="see" href={'#' + (after?.id ?? 'home')}>{after?.label ?? home}<ArrowRight size={17} /></a>
              </div>
            </div>
          </section>;
        })}
        <nav id="toc" hidden aria-label={t('On this page', 'На этой странице')}>
          <strong>{t('On this page', 'На этой странице')}</strong>
          <div />
        </nav>
        <footer>
          <span>Mimir Poker {version} · {t('Source alpha', 'Альфа из исходников')}</span>
          <a href={STATS_URL[lang]}>Mimir Open Stats</a>
          <a href="#install">{t('Run locally', 'Запуск')}</a>
          <a href={t('/privacy.html', '/privacy-ru.html')}>{t('Privacy', 'Конфиденциальность')}</a>
          <a href={source}>{t('Source code', 'Исходный код')}</a>
          <a href={options.file('LICENSE')}>AGPL-3.0-only</a>
          <a href="#guide">{t('Back to top', 'Наверх')} ↑</a>
        </footer>
      </main>
    </div>
    <SearchDialog t={t} />
  </>);
}
