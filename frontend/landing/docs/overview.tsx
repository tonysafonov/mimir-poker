/** @jsxRuntime classic */
import * as React from 'react';
import { ArrowRight, Plug, Target, Upload } from 'lucide-react';
import type { Guide } from './guide';

type Props = Pick<Guide, 't'>;

export function Example({ t, study = false }: Props & { study?: boolean }) {
  const id = (name: string) => study ? 'study-' + name : name;
  return <div className="lab">
    <div>
      <h3>{t('Am I folding more on the BB?', 'Я стал чаще фолдить на BB?')}</h3>
      <p>{t(
        'You fold 60% of the time against BTN and 40% against SB. Change the share of opens from the button to see how your overall fold rate changes.',
        'Против BTN вы фолдите 60% рук, против SB — 40%. Измените долю открытий с баттона и следите за общим фолдом.',
      )}</p>
      <a className="see" href={study ? '#practice' : '#study'}>
        {study ? t('First exercise', 'Первая тренировка') : t('Explore the 700-hand example', 'Разобрать на 700 руках')}
        <ArrowRight size={16} />
      </a>
    </div>
    <div>
      <div className="value">{t('BB fold', 'Фолд на BB')}<strong id={id('rate')}>45%</strong></div>
      <div className="fig"><span id={id('btn')}>BTN 25%</span><span id={id('sb')}>SB 75%</span></div>
      <input id={id('mix')} type="range" min="0" max="100" step="5" defaultValue="25"
        aria-label={t('BTN share of opens', 'Доля открытий BTN')} />
      <small id={id('count')} aria-live="polite" aria-atomic="true">90 {t('folds in 200 decisions', 'фолдов из 200 решений')}</small>
    </div>
  </div>;
}

export function Overview({ t }: Props): React.ReactElement {
  const actions = [
    {
      id: 'import', Icon: Upload, label: t('Import hands', 'Загрузить руки'),
      text: t('Bring in hand histories and check what was imported.', 'Перенесите историю из своего рума и проверьте импорт.'),
    },
    {
      id: 'practice', Icon: Target, label: t('Practise a spot', 'Потренироваться'),
      text: t('Make a decision before seeing how the hand ended.', 'Примите решение, прежде чем увидите исход раздачи.'),
    },
    {
      id: 'mcp', Icon: Plug, label: t('Connect AI', 'Подключить ИИ'),
      text: t('Review past hands with Codex, Claude or Cursor using MCP.', 'Разберите сыгранные руки с Codex, Claude или Cursor через MCP.'),
    },
  ];
  return <div id="home" tabIndex={-1}>
    <div className="hero">
      <div>
        <div className="eyebrow">{t('Player guide', 'Руководство игрока')}</div>
        <h1>{t('Your first session review', 'Первый разбор сессии')}</h1>
        <p>{t('Pick a session, find a close decision and replay the hand to see where the pot grew.',
          'Выберите сессию, найдите спорную раздачу и посмотрите в реплеере, где изменился банк.')}</p>
        <a className="primary" href="#review">{t('Start reviewing', 'Начать разбор')} <ArrowRight size={17} /></a>
        <a className="start-demo" href="#start">{t('No hands yet?', 'Пока нет своих рук?')}</a>
      </div>
      <img src="/docs/cards.svg" width="360" height="245" alt="" />
    </div>
    <h2>{t('What do you want to do?', 'Что хотите сделать?')}</h2>
    <div className="deck">
      {actions.map(({ id, Icon, label, text }) => <a className="entry" key={id} href={'#' + id}>
        <div><Icon size={23} /><ArrowRight size={17} /></div>
        <h3>{label}</h3>
        <p>{text}</p>
      </a>)}
    </div>
    <div className="interactive">
      <h2>{t('Try an example', 'Попробуйте на примере')}</h2>
      <Example t={t} />
    </div>
  </div>;
}
