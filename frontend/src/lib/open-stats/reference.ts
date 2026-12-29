import type { OpenStat } from './types';
import { actionExamples } from './examples';
import registry from './registry.json';

// The primary register is owned by the reporting engine. Additional quick filters
// and dynamic Next/Faced measurements are kept distinct from General cells.
const analogous: Record<string, string> = {
  hands: 'summary.hands.Total', vpip: 'summary.vpip.Total', pfr: 'summary.pfr.Total',
  threebet: 'preflop.three_bet.Total', wtsd: 'postflop.wtsd.Total', wsd: 'postflop.wsd.Total',
  wwsf: 'postflop.wwsf.Total', four_bet_range: 'preflop.four_bet_range.Total',
};

const quick: Record<string, {rules: string[]; examples: string[][]}> = registry.quick;

export function references(ru: boolean, general: OpenStat[]): OpenStat[] {
  const pick = (en: string, translated: string) => ru ? translated : en;
  const group = pick('Reports', 'Отчёты');
  const cases = pick('Hands matching the selected report line', 'Руки, соответствующие выбранной линии отчёта');
  const page = pick('The report starts from its own filtered hands. To compare with Stats, reproduce that selection first.',
    'Отчёт считает по своей выборке рук. Для сравнения со «Статистикой» сначала воспроизведите её фильтры.');
  const none = pick('An empty sample has no rate.', 'При пустой выборке частота не определена.');
  const spec: OpenStat[] = [];
  const names: Record<string, string> = registry.reports;

  function add(key: string, title: string, formula: string, description: string, example: string,
    sample = cases, numerator = '', denominator = '', note = page, code = 'reports/split', test = 'report_stat_sets_behaviour') {
    const id = 'reports.' + key;
    const alias = names[key] ?? title;
    const fullTitle = group + ' · ' + title;
    const evidence = quick[id];
    const rule = evidence?.rules[0];
    const auditId = rule ? id : analogous[key];
    const steps = example.split(' → ');
    spec.push({
      id, rowId: id, rowTitle: title, title: fullTitle, column: 'Total', kind: 'reference', section: 'reports',
      slug: 'reports-' + key.replaceAll('_', '-'), group, formula, description, notes: [note], sample, numerator, denominator,
      aliases: [alias, key.replaceAll('_', ' '), ...(rule ? [rule] : [])],
      rules: rule ? [rule] : [], version: registry.version, auditId,
      code: 'backend/app/' + (rule ? 'h2n/definitions' : code) + '.py',
      test: 'backend/tests/test_' + (rule ? 'general_audit' : test) + '.py',
      related: [], prompt: '',
      examples: evidence ? actionExamples(evidence.examples, ru, rule) : [{ steps, effect: 'input', explanation: sourceExplanation(sample) }],
    });
  }

  function sourceExplanation(sample: string) {
    return pick('Sample · ', 'Выборка · ') + sample;
  }

  for (const [key, id] of Object.entries(analogous)) {
    const base = general.find(s => s.id === id)!;
    spec.push({
      ...base, id: 'reports.' + key, auditId: id, kind: 'reference', slug: 'reports-' + key.replaceAll('_', '-'),
      section: 'reports', group, column: 'Total', rowId: 'reports.' + key, title: group + ' · ' + base.title,
      code: 'backend/app/reports/split.py', test: 'backend/tests/test_report_stat_sets_behaviour.py',
      notes: [page, ...base.notes], related: [id], prompt: '',
    });
  }
  const rate = (key: string, title: string, action: string, opp: string, note = none) => {
    add(key, title, pick('100 × cases / opportunities, %', '100 × действия / возможности, %'),
      action + '. ' + opp + '.', '7 / 20 → 100 × 7 / 20 = 35%', opp, action, opp, note);
  };
  rate('raise_first_in', pick('Raise first in · RFI', 'Открытие первым · RFI'), pick('Raises into an unopened pot', 'Рейзы в неоткрытом банке'),
    pick('Chances to raise before any voluntary entry, across all positions', 'Возможности повысить до первого добровольного входа, по всем позициям'),
    pick('Steal limits this rule to BTN and SB. Open Raise also includes isolation raises.', 'Стил ограничивает это правило BTN и SB. Open Raise также включает изоляцию лимперов.'));
  const last = pick('Flop opening decisions after a raise as the player’s last preflop action', 'Решения чек или бет на флопе, если последним действием игрока на префлопе был рейз');
  const reraised = pick('A 3-bet followed by calls qualifies here. The C-Bet row in Stats requires exactly one preflop raise.',
    '3-бет с последующими коллами подходит. Строка C-Bet в «Статистике» требует ровно одного префлоп-рейза.');
  rate('cbet_flop', pick('Flop C-Bet', 'Контбет флопа'), pick('Flop bets', 'Ставки на флопе'), last, reraised);
  rate('missed_cbet', pick('Missed flop C-Bet', 'Пропуск контбета флопа'), pick('Flop checks', 'Чеки на флопе'), last, reraised);
  rate('barrel2_turn', pick('Second barrel', 'Второй баррель'), pick('Turn bets', 'Ставки на тёрне'),
    pick('Chances to bet after ending flop action with a bet or raise', 'Возможности поставить после ставки или рейза последним действием игрока на флопе'),
    pick('No preflop raise is required.', 'Префлоп-рейз не требуется.'));
  rate('barrel3', pick('Third barrel', 'Третий баррель'), pick('River bets', 'Ставки на ривере'),
    pick('Chances to bet after finishing the flop with a bet or raise and the turn with a bet', 'Возможности поставить после ставки или рейза последним действием флопа и ставки последним действием тёрна'),
    pick('No preflop raise is required.', 'Префлоп-рейз не требуется.'));
  const reply = pick('Replies to the final aggressor’s flop bet after a preflop call as the last action',
    'Ответы на ставку последнего агрессора на флопе после колла последним действием на префлопе');
  rate('call_cbet', pick('Call flop C-Bet', 'Колл контбета флопа'), pick('Calls', 'Коллы'), reply);
  rate('raise_cbet', pick('Raise flop C-Bet', 'Рейз контбета флопа'), pick('Raises', 'Рейзы'),
    reply + pick(' with a legal raise', ' с возможностью повысить'),
    pick('A covering shove heads-up removes the opportunity. The shared Stats reply distribution retains it.',
      'Покрывающий олл-ин один на один убирает возможность. В общей выборке ответов «Статистики» он остаётся.'));

  add('opps', pick('Opportunities', 'Возможности'), pick('Count eligible hands', 'Число подходящих рук'),
    pick('Hands that reached the measured decision, including those where another action was taken.', 'Руки с измеряемым решением, включая выбор другого действия.'),
    pick('7 bets + 13 checks → 20 opportunities', '7 ставок + 13 чеков → 20 возможностей'), pick('Decisions in this line', 'Решения в этой линии'));
  add('stat_value', pick('Stat value', 'Значение стата'), pick('100 × hits / opportunities, %', '100 × совпадения / возможности, %'),
    pick('The share of eligible hands taking this line. A sizing split uses the largest eligible sample, at least its case count.',
      'Доля подходящих рук с этой линией. При разбивке по сайзингу используется наибольшая подходящая выборка, не меньше числа совпадений.'),
    '100 × 7 / 20 → 35%', pick('Opportunities', 'Возможности'));
  add('hits1000', pick('Hits per 1,000 hands', 'Совпадений на 1000 рук'), pick('1,000 × hits / all hands', '1000 × совпадения / все руки'),
    pick('Measures how often you take the line across all hands in scope.', 'Как часто встречается линия среди всех рук в выборке.'),
    '1000 × 12 / 600 → 20', pick('All hands before the line filter', 'Все руки до отбора по линии'));
  add('ag', pick('Aggression', 'Агрессия'), '(Bet + Raise) / Call',
    pick('The default hand-start report counts voluntary actions with a bet or raise available, including preflop. Other pages pool bet-or-raise hands and call hands across postflop streets.',
      'В основном отчёте от начала раздачи считаются добровольные вложения при доступной ставке или рейзе, включая префлоп. В других отчётах по улицам постфлопа суммируются руки со ставкой или рейзом и руки с коллом.'),
    '8 / 4 → 2', pick('Start page uses hands with qualifying actions. Other reports add both counts.', 'На стартовой странице — руки с подходящими действиями. В остальных — сумма двух счётчиков.'));
  rate('won_hand', pick('Won hand', 'Выигранные руки'), pick('Winning hands, including split pots', 'Выигранные руки, включая делёж банка'), cases);

  const bb = pick('Convert each hand at its own main blind before adding results.', 'Перед суммированием переведите каждую руку в её собственные большие блайнды.');
  const ev = pick('Adjust eligible all-in outcomes for equity. Other results stay at their actual value.', 'Для подходящих олл-инов результат корректируется по эквити. Остальные руки сохраняют фактический результат.');
  const cash = pick('Cash amounts use one currency. Tournament hands use chips.', 'В кэше используйте одну валюту. В турнирных раздачах результат в фишках.');
  add('won', pick('Won', 'Чистый выигрыш'), pick('Σ net result', 'Σ чистых результатов'), cash, '+12 − 5 → +7');
  add('won_bb', pick('Won in bb', 'Выигрыш в бб'), 'Σ bb', bb, '+3 bb − 1 bb → +2 bb');
  add('won_ev', pick('EV-adjusted winnings', 'Выигрыш по EV'), 'Σ EV', ev, '+9 − 5 → +4', cases, '', '', cash, 'money', 'money_h2n');
  add('won_ev_bb', pick('EV-adjusted winnings in bb', 'Выигрыш по EV в бб'), 'Σ EV bb', ev, '+2 bb − 1 bb → +1 bb', cases, '', '', bb);
  add('ev_diff', pick('All-in EV difference', 'Разница с All-in EV'), 'Won − Won EV',
    pick('Positive when actual winnings exceed adjusted winnings.', 'Знак плюс, если выигрыш больше скорректированного результата.'), '7 − 4 → +3');
  add('bb100', pick('Win rate', 'Винрейт'), '100 × Σ bb / N', bb, '100 × 12 / 400 → 3 bb/100');
  add('ev_bb100', pick('EV win rate', 'Винрейт по EV'), '100 × Σ EV bb / N', ev, '100 × 8 / 400 → 2 bb/100', cases, '', '', bb);
  add('won_nsd_bb100', pick('Won without showdown', 'Выигрыш без вскрытия'), '100 × Σ NSD bb / N',
    pick('Only hands without showdown contribute winnings. All selected hands count towards N.', 'В сумму входят результаты без вскрытия. В N входят все выбранные руки.'), '100 × (−8) / 400 → −2 bb/100');
  add('won_from_user', pick('Won from user', 'Выиграно у пользователя'), pick('Σ result vs. user', 'Σ результатов против пользователя'),
    pick('Isolates transfers involving the first seated user account in each hand. A missing user contributes zero.',
      'Учитываются расчёты с первым по месту аккаунтом пользователя в раздаче. Если такого аккаунта нет, вклад нулевой.'), '+12 − 4 → +8');
  add('rake', pick('Rake paid', 'Уплаченный рейк'), pick('Σ player rake', 'Σ рейка игрока'),
    pick('Sum the player’s allocated rake and jackpot fees in cash games.', 'Сумма долей рейка игрока и взносов в джекпот в кэш-игре.'), '0.04 + 0.03 → 0.07');
  add('rake_bb100', pick('Rake per 100 hands', 'Рейк на 100 рук'), '100 × Σ rake bb / N', bb, '100 × 16 / 400 → 4 bb/100');
  add('rakeback', pick('Rakeback', 'Рейкбек'), pick('Σ ((rake + jackpot) × account rate)', 'Σ ((рейк + джекпот) × ставка аккаунта)'),
    pick('Apply each account’s rate to cash rake plus jackpot fees.', 'Ставка из настроек каждого аккаунта применяется к сумме рейка и взносов в джекпот в кэше.'), '20 × 30% → 6');
  add('bonus', pick('Bonus', 'Бонус'), pick('Σ bonuses in date range', 'Σ бонусов за период'),
    pick('Includes account bonuses from the first through the last hand date. No amount is allocated to split rows.', 'Сумма бонусов аккаунтов с даты первой по дату последней раздачи. По строкам разбивки бонус не распределяется.'),
    '10 + 5 → 15', pick('Selected accounts and dates', 'Выбранные аккаунты и даты'));

  const time = pick('Use occupied 90-second slots. Each hand covers two consecutive slots. Overlaps count only once.',
    'Учитывайте занятые интервалы по 90 секунд. Раздача занимает два последовательных интервала. Пересечения считаются один раз.');
  const timed = (key: string, title: string, formula: string, text: string, example: string) =>
    add(key, title, formula, text, example, pick('Hands with a start time', 'Раздачи со временем начала'), '', '', page, 'sessions_h2n', 'sessions_h2n');
  timed('hands_h', pick('Hands per hour', 'Раздачи в час'), 'N / h', time, '50 / 0.5 → 100');
  timed('ev_h', pick('EV won per hour', 'Выигрыш по EV в час'), 'Won EV / h', time, '+12 / 0.5 → +24');
  timed('duration', pick('Duration', 'Длительность'), 'Σ (end − start)',
    pick('Combine overlapping intervals from each hand start to 180 seconds later. Sum the merged spans.', 'Объедините пересекающиеся интервалы длиной 180 секунд от начала каждой руки. Сложите длины объединённых интервалов.'),
    '12:00–12:03 + 12:01–12:04 → 4 min');
  timed('avg_tables', pick('Average tables', 'Среднее число столов'), '⌊Σ tables / slots⌋',
    pick('Count distinct tables in each 90-second slot with a hand start. Round the mean down. Fast-fold pools have no value.',
      'Для каждого 90-секундного интервала со стартами рук посчитайте разные столы. Округлите среднее вниз. При наличии быстрого покера значение отсутствует.'),
    '(2 + 3) / 2 → 2');
  add('dispersion', pick('Dispersion in bb', 'Разброс в бб'), '√(Σ (bb − μ)² / N)',
    pick('Population standard deviation of net results in big blinds. One hand gives zero.', 'Стандартное отклонение результата в бб с делением на N. Для одной руки равно нулю.'),
    '−2 bb, +2 bb → 2 bb');
  add('avg_pot', pick('Average pot at the action', 'Средний банк в момент действия'), 'Σ pot bb / N',
    pick('Include the effective pot before the decision and chips added by the player up to their effective stack. Include room cash drops.',
      'Учитывается покрываемая игроком часть банка до решения и его вложение в пределах эффективного стека. Денежная добавка рума входит в банк.'),
    '(8 + 12) / 2 → 10 bb', pick('Actions with a known pot', 'Действия с известным банком'));

  const ap = pick('Action Profit adds the amount committed before the decision to the EV-adjusted result. Round to cents or full tournament chips, then convert to bb. Folds contribute zero.',
    'Для Action Profit прибавьте к результату по EV вложения до решения. Округлите до центов или целых турнирных фишек и переведите в бб. Фолд даёт нулевой вклад.');
  const apSample = pick('Hands with a measured action', 'Руки с измеренным действием');
  add('ap_bbs', 'Action Profit · bb', 'Σ AP', ap, '−3 bb + 5 bb → +2 bb', apSample, '', '', page, 'reports/spots');
  for (const [key, title, sample] of [
    ['ap_bbh', 'Action Profit', apSample],
    ['ap_weak', pick('Action Profit · Weak', 'Action Profit · Слабые руки'), pick('Weak hands with a known category at the hit. Use the flop for preflop actions.', 'Слабые руки с известной категорией на улице действия. Для префлопа используется флоп.')],
    ['ap_vs_user', pick('Action Profit vs. user', 'Action Profit против пользователя'), pick('Opponent actions against the user', 'Действия соперника против пользователя')],
    ...[['call', 'Колл'], ['raise', 'Рейз'], ['check', 'Чек'], ['bet', 'Ставка']].map(([name, translation]) => [
      name + '_profit', pick(name[0].toUpperCase() + name.slice(1) + ' Profit', 'Прибыль действия · ' + translation),
      pick('All opportunities where the player chose this action, even outside the case hands.',
        'Все возможности с выбранным действием, в том числе за пределами рук, попавших в числитель.'),
    ]),
  ]) add(key, title + pick(' · bb/hand', ' · бб/руку'), 'Σ AP / N', ap, '(+2 − 1) / 2 → +0.5 bb', sample, 'Σ AP', sample);

  const tournaments = pick('Tournaments in the report', 'Турниры отчёта');
  add('tournaments', pick('Tournament count', 'Число турниров'), pick('Count tournaments', 'Количество турниров'),
    pick('Count tournaments rather than their hands.', 'Несколько рук одного турнира дают один турнир.'), pick('9 hands in 2 events → 2', '9 раздач в двух турнирах → 2'), tournaments, '', '', page, 'reports/views');
  add('chipev_t', pick('ChipEV per tournament', 'ChipEV на турнир'), 'Σ ChipEV / N',
    pick('Divide total EV-adjusted tournament chips by the number of tournaments.', 'Суммарный результат по EV в фишках делится на число турниров.'), '+900 / 3 → +300', tournaments, '', '', page, 'reports/views');
  add('abi', pick('Average buy-in', 'Средний бай-ин'), 'Σ buy-in / N',
    pick('Use known entry prices including fees from hand headers. Exclude missing prices from both sums.',
      'Берутся известные цены входа с комиссией из заголовков раздач. Неизвестные цены исключаются из обоих счётчиков.'),
    '(1 + 3) / 2 → 2', pick('Known entry prices', 'Известные цены входа'), '', '', page, 'reports/views');

  const costs = pick('Every entry with fees, counted re-entries, rebuys and add-ons. Keep currencies separate.',
    'Все входы с комиссиями, учтённые повторные входы, ребаи и аддоны. Считайте валюты отдельно.');
  const tournament = (key: string, title: string, formula: string, detail: string, example: string, sample: string) =>
    add(key, title, formula, detail, example, sample, '', '', costs, 'tournament_results', 'tournament_results_behaviour');
  const known = pick('Known results and complete costs', 'Известные результаты и полные расходы');
  tournament('roi', 'ROI', '100 × Σ net / Σ invested, %', pick('Sum net results and investments across the same paid events. A free tournament with zero total cost is excluded from both.',
    'Сложите результаты и вложения по одним и тем же платным турнирам. Турниры с нулевыми расходами исключаются из обеих сумм.'), '100 × (12 − 10) / 10 → 20%', known + ' · Invested > 0');
  tournament('itm', 'ITM', '100 × ITM / N, %', pick('Count finishes in the prizes. If a payment could consist entirely of an unreported bounty, leave that result unknown.',
    'Считаются попадания в призы. Если вся выплата могла быть неуказанной наградой за выбивание, результат считается неизвестным.'), '100 × 3 / 20 → 15%',
    pick('Tournaments with known prize status', 'Турниры с известным попаданием или непопаданием в призы'));
  tournament('net_won', pick('Tournament net result', 'Чистый результат турнира'), 'Prizes − Invested',
    pick('Subtract all costs from total prizes including bounties.', 'Из всех призовых с учётом наград за выбивания вычитаются все затраты.'), '25 − 10 → +15', known);
  tournament('buyins_won', pick('Buy-ins won', 'Выигрыш в бай-инах'), 'Net / Entry',
    pick('Divide each result by the full price of one entry. A free entry has no ratio.', 'Результат каждого турнира делится на полную стоимость одного входа. При бесплатном входе отношение не определено.'), '15 / 5 → 3 BI', known + ' · Entry > 0');
  return spec;
}
