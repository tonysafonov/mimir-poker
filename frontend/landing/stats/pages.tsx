/** @jsxRuntime classic */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ArrowRight, ArrowUpRight, Check, ChevronLeft, ChevronRight, CodeXml, Copy, FileCheck2, Globe,
  History, Minus, Moon, Search, Sun,
} from 'lucide-react';
import { openStats } from '../../src/lib/open-stats/catalog';
import type { OpenStat } from '../../src/lib/open-stats/types';
import { DOCS_URL, PAGE_URL, STATS_URL, type Lang } from '../i18n';
import { searchTerms } from '../../src/lib/open-stats/search';
import { tally } from './tally';

type Site = {
  lang: Lang;
  t: (en: string, ru: string) => string;
  all: OpenStat[];
  source: string;
  version: string;
};

const origin = 'https://mimirpoker.com';

function Catalog({ site }: { site: Site }) {
  const { all, lang, t } = site;
  const sections = new Map(all.map(s => [s.section, s.group]));
  const search = t('Search stats', 'Поиск статов');
  return <>
    <div className="intro">
      <div>
        <h1>Mimir Open Stats</h1>
        <p>{t('Pick a stat and a column to see the formula, replay examples and check which decisions count.',
          'Выберите стат и столбец. Посмотрите формулу и разберите на примерах, какие решения входят в выборку.')}</p>
      </div>
      <a className="preview" href={STATS_URL[lang] + '/cbet-flop'}>
        <div><strong>{t('Flop C-Bet', 'Контбет флопа')}</strong><ArrowRight size={18} /></div>
        <div className="miniature">
          <span><Check size={15} />{t('Bet', 'Ставка')}</span>
          <span><Minus size={15} />{t('Check', 'Чек')}</span>
          <b>1 / 2 = 50%</b>
        </div>
        <p>{t('Why does a lead by the BB change the sample?', 'Почему донк BB меняет выборку?')}</p>
      </a>
    </div>
    <div className="interactive filters">
      <label><Search size={20} />
        <input type="search" id="filter" aria-label={search} autoComplete="off" spellCheck={false}
          placeholder={t('VPIP, 3bet BTN, cbet', 'ВПИП, 3бет BTN, контбет')} />
        <kbd>/</kbd>
      </label>
      <div className="groups" role="group" aria-label={t('Group', 'Группа')}>
        <button data-filter="" aria-pressed="true">{t('All', 'Все')}</button>
        {[...sections].map(([section, name]) => <button key={section} data-filter={section} aria-pressed="false">{name}</button>)}
      </div>
      <div className="results"><span role="status" aria-atomic="true">{t('Matches', 'Найдено')} <b>{all.length}</b> / {all.length}</span>
        <button id="reset" hidden>{t('Clear filters', 'Сбросить фильтры')}</button>
      </div>
      <p id="empty" hidden>{t('No matches. Try a shorter name or another group.', 'Совпадений нет. Сократите запрос или выберите другую группу.')}</p>
    </div>
    {[...sections].map(([section, name]) => {
      const cells = all.filter(s => s.section === section);
      const rows = new Map(cells.map(s => [s.rowId, s.rowTitle]));
      return <div key={section} data-section={section}>
        <h2>{name}</h2>
        {[...rows].map(([id, title]) => {
          const variants = cells.filter(s => s.rowId === id);
          return <div key={id} className="stat-row">
            <a href={STATS_URL[lang] + '/' + variants[0].slug}>{title}</a>
            <div className="columns">
              {variants.map(s => {
                const terms = searchTerms(s);
                return <a key={s.id} href={STATS_URL[lang] + '/' + s.slug} data-terms={terms.join(' ')} aria-label={s.title}>
                  {variants.length === 1 && (s.title === s.rowTitle || s.column === 'Total') ? <ArrowRight size={16} /> : s.column}
                </a>;
              })}
            </div>
          </div>;
        })}
      </div>;
    })}
  </>;
}

function Examples({ stat, t }: { stat: OpenStat; t: Site['t'] }) {
  const effects = {
    case: t('Action counted', 'Действие учтено'),
    miss: t('Opportunity only', 'Только возможность'),
    excluded: t('Outside the sample', 'Вне выборки'),
    input: t('Formula input', 'Данные для расчёта'),
  };
  return <div className="examples">
    <h2>{t('Replay fictional examples', 'Разбор вымышленных примеров')}</h2>
    <button className="interactive see" id="reveal">{t('Show all steps and results', 'Показать все шаги и результаты')}</button>
    {stat.auditId && stat.examples.some(example => example.effect === 'case') && <div className="tally" role="status" aria-atomic="true">
      <span>{t('Completed examples', 'Пройдено примеров')} <b>{stat.examples.length}</b> / {stat.examples.length}</span>
      <strong>{tally(stat.examples.map(e => e.effect))}</strong>
      <p>{t('Each result adds its action and opportunity counts to the total. An excluded hand changes neither count.',
        'После каждого примера складываем действия и возможности. Раздача вне выборки не меняет ни один счётчик.')}</p>
    </div>}
    {stat.examples.map(({ effect, steps, explanation }, i) => <div className="example" key={i}>
      <h3>{t('Example ', 'Пример ')}{i + 1}</h3>
      <div className="interactive steps">
        <button className="previous"><ChevronLeft size={16} />{t('Back', 'Назад')}</button>
        <span>{t('Step', 'Шаг')} <b>1</b> / {steps.length + 1}</span>
        <button className="advance">{t('Next', 'Далее')}<ChevronRight size={16} /></button>
      </div>
      <div aria-live="polite">
        <ol>{steps.map((step, n) => <li key={n}>{step}</li>)}</ol>
        <div className="effect" data-effect={effect}>
          <strong>{effects[effect]}</strong>
          {effect !== 'input' && <>
            <span>{t('Numerator', 'Числитель')} <b>{effect === 'case' ? '+1' : '+0'}</b></span>
            <span>{t('Denominator', 'Знаменатель')} <b>{effect === 'excluded' ? '+0' : '+1'}</b></span>
          </>}
          <p>{explanation}</p>
        </div>
      </div>
    </div>)}
  </div>;
}

function Detail({ site, stat }: { site: Site; stat: OpenStat }) {
  const { t, lang, all, source } = site;
  const root = STATS_URL[lang];
  const spec = stat.section === 'field' ? 'docs/specs/FIELD.md' : 'docs/specs/H2N-COMPATIBLE-STATS.md';
  const file = source.includes('/tree/') ? source.replace('/tree/', '/blob/') : source + '/blob/HEAD';
  const variants = all.filter(s => s.rowId === stat.rowId);
  const related = stat.related.flatMap(id => all.filter(s => s.id === id && s.rowId !== stat.rowId));
  return <>
    <div className="crumb"><a href={root}>Mimir Open Stats</a><ChevronRight size={15} />{stat.group}</div>
    <h1>{stat.title}</h1>
    {variants.length > 1 && <nav className="columns variants" aria-label={t('Column', 'Столбец')}>
      {variants.map(s => <a key={s.id} href={root + '/' + s.slug} aria-current={s.id === stat.id ? 'page' : undefined}>{s.column}</a>)}
    </nav>}
    <div className="reading">
      <article>
        <p className="description">{stat.description}</p>
        <div className="formula">
          <h2>{t('Formula', 'Формула')}</h2>
          <p>{stat.formula}</p>
          <dl>
            {stat.numerator && <><dt>{t('Numerator', 'Числитель')}</dt><dd>{stat.numerator}</dd></>}
            {stat.denominator && <><dt>{t('Denominator', 'Знаменатель')}</dt><dd>{stat.denominator}</dd></>}
            <dt>{t('Sample', 'Выборка')}</dt><dd>{stat.sample}</dd>
          </dl>
        </div>
        {stat.notes.length > 0 && <>
          <h2>{t('What changes the count?', 'Что влияет на расчёт?')}</h2>
          <ul>{stat.notes.map(note => <li key={note}>{note}</li>)}</ul>
        </>}
        {stat.examples.length > 0 && <Examples stat={stat} t={t} />}
        <h2>{t('Compare the same sample', 'Сверка на одной выборке')}</h2>
        <p>{t('Match the database, player, format, dates, stakes and hand filters. Check the column and the raw counts before comparing rounded values.',
          'Выберите одинаковые базу, игрока, формат, даты, лимиты и фильтры раздач. Перед сравнением округлённых значений сверьте столбец и исходные счётчики.')}</p>
        <p>{stat.auditId ? t('In Mimir open Stats → Open Stats. Pick this stat and inspect the rows behind the calculation. The list uses your current Stats filters.',
          'В Mimir откройте «Статистика → Open Stats». Выберите этот показатель и проверьте раздачи расчёта с текущими фильтрами «Статистики».')
          : t('The app shows this definition and its worked example. Use the original report to check your own sample.',
            'В приложении доступны правило и пример. Свою выборку смотрите в исходном отчёте.')}</p>
        {stat.prompt && <div className="verify">
          <a className="see" href={DOCS_URL[lang] + '#mcp'}>{t('Set up MCP', 'Настроить MCP')}<ArrowRight size={16} /></a>
          <p id="prompt">{stat.prompt}</p>
          <div className="interactive">
            <button className="primary" id="copy"><Copy size={15} />{t('Copy prompt', 'Скопировать запрос')}</button>
            <span role="status" />
          </div>
        </div>}
      </article>
      <aside>
        {related.length > 0 && <div>
          <h2>{t('Related stats', 'Связанные статы')}</h2>
          {related.map(s => <a key={s.id} href={root + '/' + s.slug}>{s.title}<ChevronRight size={15} /></a>)}
        </div>}
        <div>
          <h2>{t('Check the rules', 'Проверить правила')}</h2>
          <code>{stat.id}</code>
          <p>{t('Stat version', 'Версия расчёта')} {stat.version}</p>
          {stat.rules.length > 0 && <p>{t('Rules', 'Правила')} · {stat.rules.join(', ')}</p>}
          <a href={file + '/' + stat.code}><CodeXml size={16} />{t('Calculation', 'Код расчёта')}</a>
          <a href={file + '/' + stat.test}><FileCheck2 size={16} />{t('Tests', 'Тесты')}</a>
          <a href={file + '/' + spec}><ArrowUpRight size={16} />{t('Specification', 'Спецификация')}</a>
          <a href={file.replace('/blob/', '/commits/') + '/' + spec}><History size={16} />{t('Rule history', 'История правил')}</a>
        </div>
      </aside>
    </div>
  </>;
}

function renderPage(template: string, site: Site, stat?: OpenStat) {
  const { lang, source, version, t } = site;
  const other = lang === 'en' ? 'ru' : 'en';
  const suffix = stat ? '/' + stat.slug : '';
  const head = renderToStaticMarkup(<>
    <title>{(stat ? stat.title + ' · ' : '') + 'Mimir Open Stats · Mimir Poker'}</title>
    <meta name="description" content={stat?.description ?? t('Poker stat formulas, opportunities and worked examples from Mimir Poker.',
      'Формулы покерных статов, возможности и примеры расчёта в Mimir Poker.')} />
    <link rel="canonical" href={origin + STATS_URL[lang] + suffix} />
    <link rel="alternate" hrefLang="en" href={origin + STATS_URL.en + suffix} />
    <link rel="alternate" hrefLang="ru" href={origin + STATS_URL.ru + suffix} />
  </>);
  const body = renderToStaticMarkup(<>
    <a className="skip" href="#stats">{t('Skip to stats', 'К статам')}</a>
    <header>
      <nav aria-label={t('Main', 'Главное меню')}>
        <a href={PAGE_URL[lang]} className="logo"><img src="/favicon.svg" alt="" width="29" height="29" />Mimir Poker</a>
        <a className="brand" href={STATS_URL[lang]}>Open Stats</a>
        <a className="docs-link" href={DOCS_URL[lang]}>{t('Docs', 'Справка')}</a>
        <a href={STATS_URL[other] + suffix} hrefLang={other} lang={other} aria-label={t('Русский', 'English')}>
          <Globe size={16} />{other.toUpperCase()}
        </a>
        <button id="theme" aria-label={t('Dark mode', 'Тёмная тема')}><Sun size={17} /><Moon size={17} /></button>
      </nav>
    </header>
    <main id="stats" tabIndex={-1}>
      {stat ? <Detail site={site} stat={stat} /> : <Catalog site={site} />}
      <footer>
        <span>Mimir Poker {version}</span>
        <a href={STATS_URL[lang]}>Mimir Open Stats</a>
        <a href={DOCS_URL[lang] + '#stats'}>{t('Review hands', 'Разбор раздач')}</a>
        <a href={source}>{t('Source code', 'Исходный код')}</a>
        <a href="#stats">{t('Back to top', 'Наверх')} ↑</a>
      </footer>
    </main>
  </>);
  return template.replace('lang="en"', 'lang="' + lang + '"')
    .replace('<!--stats-head-->', () => head).replace('<!--stats-body-->', () => body);
}

export function statsPages(source: string, version: string) {
  const pages = new Map<string, (template: string) => string>();
  for (const lang of ['en', 'ru'] as const) {
    const site: Site = { lang, source, version, all: openStats(lang), t: (en, ru) => lang === 'ru' ? ru : en };
    pages.set(STATS_URL[lang], template => renderPage(template, site));
    for (const stat of site.all) {
      const path = STATS_URL[lang] + '/' + stat.slug;
      if (pages.has(path) || !/^[a-z0-9-]+$/.test(stat.slug)) throw new Error('Invalid stat route ' + path);
      pages.set(path, template => renderPage(template, site, stat));
    }
  }
  return pages;
}
