import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArrowUpRight, ChevronDown, Link2, Search } from 'lucide-react';
import { DOCS_URL, PAGE_URL, type Lang } from '../i18n';
import { gettingStarted, review } from './play';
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

export function renderGuide(lang: Lang, source: string, version: string) {
  const ru = lang === 'ru';
  const t = (english: string, russian: string) => ru ? russian : english;
  const revision = source.includes('/tree/') ? source.replace('/tree/', '/blob/') : source + '/blob/HEAD';
  const demo = '/demo.html?screen=/explore/stats' + t('', '&lang=ru');
  const options = { ru, t, source, file: (path: string) => revision + '/' + path, demo };
  const chapters = [gettingStarted, review, training, connections, support].map(chapter => chapter(options));
  const home = PAGE_URL[lang];
  const search = t('Search the guide', 'Поиск по справке');
  return renderToStaticMarkup(<>
    <a className="skip" href="#guide">{t('Skip to the guide', 'К руководству')}</a>
    <header>
      <nav aria-label={t('Main', 'Главное меню')}>
        <a href={home} className="logo"><img src="/favicon.svg" alt="" width="26" height="26" />Mimir <span>Poker</span></a>
        <a className="try" href={demo}>{t('Live demo', 'Демо')} <ArrowUpRight size={15} /></a>
        {(['en', 'ru'] as const).map(l => <a key={l} href={DOCS_URL[l]} hrefLang={l} lang={l}
          aria-current={l === lang ? 'page' : undefined}>{l.toUpperCase()}</a>)}
      </nav>
    </header>
    <div className="layout">
      <nav id="contents" aria-label={t('Contents', 'Содержание')}>
        <button type="button" aria-expanded="false" aria-controls="topics">
          <span>{t('Contents & search', 'Содержание и поиск')}</span><ChevronDown size={18} />
        </button>
        <div id="topics">
          <label hidden><Search size={17} /><input type="search" placeholder={search} aria-label={search}
            autoComplete="off" spellCheck={false} /><kbd>/</kbd></label>
          <div className="links">
            {chapters.map(({ title, topics }) => <div key={title}>
              <h2>{title}</h2>
              {topics.map(topic => <a key={topic.id} href={'#' + topic.id}>{topic.title}</a>)}
            </div>)}
            <p role="status" hidden>{t('No matches. Try a shorter term.', 'Ничего не найдено. Попробуйте часть слова.')}</p>
          </div>
        </div>
      </nav>
      <main id="guide">
        <div className="intro">
          <small>Mimir Poker {version} · {t('Source alpha', 'Альфа из исходников')}</small>
          <h1 className="brand-display">{t('Player guide', 'Руководство игрока')}</h1>
          <p className="brand-lede">{t(
            'Review a session, trace a stat back to the hands that counted and practise the decision before you see the result.',
            'Разберите сессию, проверьте стат по раздачам и потренируйтесь принимать решения до того, как увидите результат.',
          )}</p>
          <div className="shortcuts">
            <a href="#install">{t('Run locally', 'Запуск')}</a>
            <a href="#practice">{t('First exercise', 'Первая тренировка')}</a>
            <a href="#mcp">Codex &amp; Claude</a>
          </div>
        </div>
        {chapters.map(({ title, topics }, index) => <div key={title} className="chapter">
          <small><span>0{index + 1}</span> {title}</small>
          {topics.map(({ id, title, body }) => <section key={id} id={id} tabIndex={-1}>
            <h2><a href={'#' + id}>{title} <Link2 size={19} aria-hidden /></a></h2>
            {body}
          </section>)}
        </div>)}
        <footer>
          <a href="#guide">{t('Back to top', 'Наверх')} ↑</a>
          <a href={t('/privacy.html', '/privacy-ru.html')}>{t('Privacy', 'Конфиденциальность')}</a>
          <a href={source}>{t('Source code', 'Исходный код')}</a>
          <a href={options.file('LICENSE')}>AGPL-3.0-only</a>
        </footer>
      </main>
    </div>
  </>);
}
