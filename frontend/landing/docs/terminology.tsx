/** @jsxRuntime classic */
import * as React from 'react';
import type { Chapter, Guide } from './guide';
import { STATS_URL } from '../i18n';
import { openStats } from '../../src/lib/open-stats/catalog';
import { rowDefinitionLines } from '../../src/lib/statistics/definitions';
import russian from '../../src/lib/i18n/ru/stats-reading';

// These are the same definitions and column exceptions as the desktop tooltips.
// The static website builds both locales in one process, without installing an app locale.
function definition(line: string, ru: boolean) {
  if (!ru) return line;
  const translation = russian[line];
  if (typeof translation !== 'string') throw new Error('Missing stat translation for ' + line);
  return translation;
}

export function terminology({ t, ru, demo }: Guide): Chapter {
  const lang = ru ? 'ru' : 'en';
  const stats = openStats(lang);
  function stat(key: string, title: string) {
    const pages = stats.filter(s => s.rowId === key);
    const [counts, ...notes] = rowDefinitionLines(key);
    if (!counts) throw new Error('Missing stat definition for ' + key);
    return <div key={key}>
      <h3 id={'stat-' + key.replace(/[._]/g, '-')}>{title}</h3>
      {key !== 'postflop.cbet' && <p>{definition(counts, ru)}</p>}
      <p className="stat-links">
        {pages.length > 1 && <span>{t('How it’s calculated', 'Как считается')}</span>}
        {pages.map(s => <a key={s.id} href={STATS_URL[lang] + '/' + s.slug} aria-label={'Mimir Open Stats · ' + s.title}>
          {pages.length === 1 ? t('How it’s calculated', 'Как считается') : s.column}
        </a>)}
      </p>
      {notes.length > 0 && <details>
        <summary>{t('When the sample changes', 'Когда меняется выборка')}</summary>
        <ul>{notes.map(note => <li key={note}>{definition(note, ru)}</li>)}</ul>
      </details>}
    </div>;
  }

  return {
    title: t('Stat glossary', 'Словарь статов'),
    topics: [
      {
        id: 'basics', title: t('VPIP, PFR and win rate', 'VPIP, PFR и винрейт'),
        body: <>
          <p>{t('A frequency is actions divided by opportunities, multiplied by 100. A dash means no chances. Zero means you had chances and never took the action.',
            'Частота — число действий, делённое на число возможностей и умноженное на 100. Прочерк означает, что возможностей не было. Ноль означает, что действие было доступно, но вы ни разу его не выбрали.')}</p>
          {stat('summary.vpip', t('VPIP · Voluntarily put money in pot', 'VPIP · Добровольное вложение в банк'))}
          {stat('summary.pfr', t('PFR · Preflop raise', 'PFR · Рейз на префлопе'))}
          <p>{t('Calling a covering shove heads-up counts for VPIP. With no chips left to raise, there is no PFR opportunity. If everyone folds to your big blind, neither stat gains a decision.',
            'Колл против покрывающего олл-ина один на один входит в VPIP. На рейз фишек не остаётся, так что возможности для PFR нет. Если все сфолдили до вашего BB, оба стата останутся без нового решения.')}</p>
          {stat('summary.hands', t('Hands', 'Раздачи'))}
          {stat('summary.bb100', t('BB/100 · Win rate', 'BB/100 · Винрейт'))}
          <p>{t('Winning 12 big blinds across 400 hands gives 12 ÷ 400 × 100 = 3 BB/100.', 'Выигрыш 12 больших блайндов за 400 рук даёт 12 ÷ 400 × 100 = 3 BB/100.')}</p>
          <a href="#stats">{t('Inspect the hands behind a stat', 'Как проверить стат по раздачам')}</a>
        </>,
      },
      {
        id: 'preflop', title: t('Opening and limping', 'Открытие и лимп'),
        body: <>
          {stat('preflop.open_raise', t('Open Raise · First raise', 'Open Raise · Первое повышение'))}
          <p>{t('With a limper ahead, raising on the button counts here. For an unopened pot only, check the filters before comparing with a first-in (RFI) range.',
            'Рейз с баттона после лимпера попадает в эту строку. При сравнении с диапазоном открытия первым (RFI) проверьте, что до вас все сфолдили.')}</p>
          {stat('preflop.call_open_raise', t('Call Open Raise · Cold call', 'Call Open Raise · Колд-колл'))}
          {stat('preflop.limp', t('Limp', 'Лимп'))}
          {stat('preflop.limp_fold', t('Limp and fold', 'Лимп-фолд'))}
        </>,
      },
      {
        id: 'reraises', title: t('3-bets, 4-bets and squeezes', '3-бет, 4-бет и сквиз'),
        body: <>
          {stat('preflop.three_bet', '3-Bet')}
          <p>{t('Example. CO opens, BTN calls, you re-raise in the BB. Total gains one 3-bet in one opportunity. The direct BB column gains neither. Without the call both counters include your raise.',
            'Пример. CO открылся, BTN заколлировал, вы повысили с BB. В Total добавится один 3-бет из одной возможности. В колонку прямых 3-бетов BB не добавится ни то, ни другое. Без колла BTN рейз попал бы в обе колонки.')}</p>
          {stat('preflop.squeeze', t('Squeeze', 'Сквиз'))}
          {stat('preflop.three_bet_ip', t('3-Bet IP · In position', '3-Bet IP · В позиции'))}
          {stat('preflop.three_bet_oop', t('3-Bet OOP · Out of position', '3-Bet OOP · Без позиции'))}
          {stat('preflop.fold_to_3bet', t('Fold to 3-Bet', 'Фолд на 3-бет'))}
          {stat('preflop.four_bet', '4-Bet')}
          {stat('preflop.four_bet_range', t('4-Bet range', 'Диапазон 4-бета'))}
          {stat('preflop.four_bet_fold', t('4-Bet and fold', '4-бет и фолд'))}
          {stat('preflop.fold_to_4bet', t('Fold to 4-Bet', 'Фолд на 4-бет'))}
          {stat('preflop.call_4bet', t('Call 4-Bet', 'Колл 4-бета'))}
          {stat('preflop.five_bet', '5-Bet')}
        </>,
      },
      {
        id: 'steal', title: t('Stealing and defending', 'Стил и защита блайндов'),
        body: <>
          {stat('steal.steal', t('Steal from BTN or SB', 'Стил с BTN или SB'))}
          {stat('steal.fold_to_3bet', t('Steal · Fold to 3-Bet', 'Стил · Фолд на 3-бет'))}
          {stat('steal.four_bet', t('Steal · 4-Bet', 'Стил · 4-бет'))}
          {stat('steal.four_bet_fold', t('Steal · 4-Bet and fold', 'Стил · 4-бет и фолд'))}
          {stat('steal.vs_steal_fold', t('Fold to steal', 'Фолд на стил'))}
          {stat('steal.vs_steal_call', t('Call a steal', 'Колл стила'))}
          {stat('steal.vs_steal_3bet', t('3-Bet vs. steal', '3-бет против стила'))}
          <a href="#study">{t('Why did my BB fold rate go up?', 'Почему я чаще фолжу на BB?')}</a>
        </>,
      },
      {
        id: 'cbet', title: t('C-bet · Continuation bet', 'Контбет · Продолженная ставка'),
        body: <>
          <p>{t('A continuation bet is a bet by the preflop aggressor. The C-Bet row in Stats looks at single-raised pots (SRP).',
            'Контбет (конбет, кбет, C-Bet) — продолженная ставка префлоп-агрессора. Строка C-Bet в «Статистике» охватывает банки с одним рейзом на префлопе (SRP).')}</p>
          <p>{t('You raise on the button and the big blind calls. They check the flop. Your bet now is a c-bet. If they bet first, you cannot make one.',
            'Вы открылись с баттона, большой блайнд заколлировал и прочекал флоп. Если вы поставите, это контбет. Если большой блайнд поставит первым, возможности для контбета у вас уже нет.')}</p>
          <p><a href="#vs-cbet">{t('How to read Fold to C-Bet', 'Как читать фолд на контбет')}</a> · <a href="#missed-cbet">{t('What if I check?', 'А если я чекну?')}</a></p>
          {stat('postflop.cbet', t('Check a street', 'Проверить по улицам'))}
          <details><summary>{t('Which flops count? Three examples', 'Какие флопы входят в выборку? Три примера')}</summary>
          <p>{t('You open on the button and the BB calls. Compare three flops with chips left to bet.', 'Вы открылись с баттона, BB заколлировал. В каждом из трёх примеров у вас остались фишки для ставки.')}</p>
          <table>
            <thead><tr><th scope="col">{t('Flop action', 'Действия на флопе')}</th><th scope="col">{t('Bets', 'Ставки')}</th><th scope="col">{t('Chances', 'Возможности')}</th></tr></thead>
            <tbody>
              <tr><th scope="row">{t('BB checks, you bet', 'BB чекает, вы ставите')}</th><td>1</td><td>1</td></tr>
              <tr><th scope="row">{t('BB checks, you check', 'BB чекает, вы чекаете')}</th><td>0</td><td>1</td></tr>
              <tr><th scope="row">{t('BB bets first', 'BB ставит первым')}</th><td>0</td><td>0</td></tr>
            </tbody>
          </table>
          <p><strong>{t('Flop C-Bet = 1 ÷ 2 × 100 = 50%.', 'Контбет флопа = 1 ÷ 2 × 100 = 50%.')}</strong> {t('A lead by the BB removes the chance. If every flop starts this way, you see a dash.', 'Донк BB исключает возможность контбета. Если так начинался каждый флоп, увидите прочерк.')}</p>
          </details>
          <h3>{t('Second and third barrels', 'Второй и третий баррель')}</h3>
          <p>{t('Your earlier bets must each get a call and no raise. Checking back the flop breaks the sequence even if you bet the turn.',
            'Каждую вашу предыдущую ставку должен кто-то заколлировать, без рейзов. Чек вдогонку на флопе прерывает серию, даже если вы поставите на тёрне.')}</p>
          <p><a href={demo}>{t('Open demo Stats', 'Открыть демо статистики')}</a></p>
        </>,
      },
      {
        id: 'vs-cbet', title: t('Facing a c-bet', 'Игра против контбета'),
        body: <>
          {stat('postflop.fold_to_cbet', t('Fold to C-Bet · All raised pots', 'Фолд на контбет · Все банки с рейзом'))}
          <p>{t('Example. You open, call a 3-bet and fold to the 3-bettor’s flop bet. That adds one fold in one chance here and in the 3-bet pot row below. The SRP row stays unchanged.',
            'Пример. Вы открылись, заколлировали 3-бет и сфолдили на ставку 3-беттора на флопе. Это один фолд из одной возможности здесь и в строке 3-бет банков ниже. Строка SRP останется без изменений.')}</p>
          {stat('postflop.vs_cbet_raised', t('Fold, call or raise a flop c-bet · SRP', 'Фолд, колл или рейз контбета на флопе · SRP'))}
          {stat('postflop.vs_cbet_3bet', t('Fold, call or raise a flop c-bet · 3-bet pot', 'Фолд, колл или рейз контбета на флопе · 3-бет банк'))}
          <p>{t('With 40 folds, 50 calls and 10 raises in 100 replies, Raise is 10% even when 20 bets were covering shoves. A raise in front of you removes your direct reply.',
            'При 40 фолдах, 50 коллах и 10 рейзах из 100 ответов частота рейза равна 10%, даже если 20 ставок были покрывающими олл-инами. Чужой рейз до вашего решения исключает прямой ответ.')}</p>
          <a href="#cbet">{t('See the bettor’s sample', 'Как считается контбет агрессора')}</a>
        </>,
      },
      {
        id: 'missed-cbet', title: t('Missed c-bet', 'Пропущенный контбет'),
        body: <>
          {stat('postflop.missed_cbet', t('Missed C-Bet · Check instead of betting', 'Пропуск контбета · Чек вместо ставки'))}
          {stat('postflop.missed_cbet_ip', t('Missed C-Bet IP', 'Пропуск в позиции (IP)'))}
          {stat('postflop.missed_cbet_ip_fold', t('Check back, fold turn', 'Чек вдогонку и фолд на тёрне'))}
          {stat('postflop.missed_cbet_oop', t('Missed C-Bet OOP', 'Пропуск без позиции (OOP)'))}
          {stat('postflop.missed_cbet_oop_fold', t('Check-fold flop', 'Чек-фолд флопа'))}
          {stat('postflop.vs_missed_cbet', t('Bet vs. missed c-bet', 'Ставка против пропущенного контбета'))}
          <p>{t('With 9 bets in 30 chances IP and 5 in 10 OOP, the total is 14/40 = 35%.', 'При 9 ставках из 30 в позиции и 5 из 10 без позиции итог равен 14/40 = 35%.')}</p>
          {stat('postflop.vs_missed_cbet_bet_ip', t('Bet flop IP', 'Ставка на флопе в позиции'))}
          {stat('postflop.vs_missed_cbet_check_fold_ip', t('Check back IP and fold', 'Чек вдогонку в позиции и фолд'))}
          {stat('postflop.vs_missed_cbet_bet_oop', t('Bet turn OOP', 'Ставка на тёрне без позиции'))}
          {stat('postflop.vs_missed_cbet_check_fold_oop', t('Check-fold OOP', 'Чек-фолд без позиции'))}
        </>,
      },
      {
        id: 'aggression', title: t('Aggression and donk bets', 'Агрессия и донк-бет'),
        body: <>
          {stat('postflop.af', t('AF · Aggression factor', 'AF · Фактор агрессии'))}
          {stat('postflop.afq', t('AFq · Aggression frequency', 'AFq · Частота агрессии'))}
          <p>{t('You bet and then re-raise on one flop, call on another and check on a third. AF = (1 + 1) ÷ 1 = 2. AFq = 1 ÷ 3 ≈ 33%.',
            'На одном флопе вы поставили и сделали ререйз, на другом заколлировали, на третьем сыграли чек. AF = (1 + 1) ÷ 1 = 2. AFq = 1 ÷ 3 ≈ 33%.')}</p>
          {stat('postflop.donk', t('Donk bet', 'Донк-бет'))}
        </>,
      },
      {
        id: 'showdown', title: t('Showdown and wins', 'Шоудаун и победы'),
        body: <>
          {stat('postflop.wtsd', t('WTSD · Went to showdown', 'WTSD · Выход на шоудаун'))}
          {stat('postflop.wsd', t('W$SD · Won at showdown', 'W$SD · Победа на вскрытии'))}
          {stat('postflop.wwsf', t('WWSF · Won when saw flop', 'WWSF · Победа после выхода на флоп'))}
          <p>{t('You acted on 100 flops, reached 30 showdowns, won 16 of them and took 25 other pots without showing. WTSD = 30/100, W$SD = 16/30 and WWSF = 41/100.',
            'Вы действовали на 100 флопах, дошли до 30 вскрытий, выиграли 16 из них и забрали ещё 25 банков без вскрытия. WTSD = 30/100, W$SD = 16/30, WWSF = 41/100.')}</p>
        </>,
      },
    ],
  };
}
