import type { OpenStat } from './types';
import registry from './registry.json';

export function detailStats(ru: boolean): OpenStat[] {
  const l = (en: string, translated: string) => ru ? translated : en;
  const stats: OpenStat[] = [];
  const cash = l('Cash hands of all hero accounts in one workspace, grouped by month, room and currency. The Money tab ignores the global player and hand filters.',
    'Кэш-раздачи всех аккаунтов героя в одной базе по месяцу, руму и валюте. Вкладка «Деньги» не применяет глобальные фильтры игрока и рук.');
  const payouts = l('Only entered cash payouts count. Tournament and mixed payouts stay separate.',
    'Учитываются введённые выплаты за кэш. Турнирные и смешанные выплаты показаны отдельно.');
  const popup = l('Use the selected stat, street and column. The sample changes with the active hand filters.',
    'Берите выбранный стат, улицу и столбец. Выборка меняется с фильтрами раздач.');

  function add(section: 'money' | 'popup', key: string, names: [string, string], formula: string, description: string,
    sample: string, calculation: string, note: string, related: string[], code?: string, test?: string) {
    const money = section === 'money';
    const group = money ? l('Money', 'Деньги') : l('Stat detail', 'Детали стата');
    const title = names[ru ? 1 : 0];
    const id = section + '.' + key;
    const steps = calculation.split(' → ');
    stats.push({
      id, rowId: id, rowTitle: title, slug: id.replace(/[._]/g, '-'), title: group + ' · ' + title,
      kind: 'reference', section, group, column: 'Total', formula, description, sample, notes: [note],
      numerator: '', denominator: '', rules: [], aliases: names, version: registry.version,
      code: code ?? (money ? 'frontend/src/lib/money/ledger.ts' : 'backend/app/api/general_popup.py'),
      test: test ?? (money ? 'frontend/tests/money-ledger.test.ts' : 'backend/tests/test_general_popup.py'),
      prompt: '', related, examples: [{ effect: 'input', steps, explanation: description }],
    });
  }

  add('money', 'total', ['Won with rakeback', 'Результат с рейкбеком'], 'Won + Rakeback + Bonus',
    l('Add the amounts paid to your net hand winnings. Estimated payments never enter the total.',
      'К результату по рукам добавьте полученный рейкбек и бонусы. Оценка будущих выплат в итог не входит.'),
    cash, '−18 + 20 + 3 → +5', payouts, ['money.rakeback_rate', 'money.estimate', 'reports.won']);
  add('money', 'rakeback_rate', ['Actual rakeback rate', 'Фактический процент рейкбека'], '100 × Rakeback / (Rake + Jackpot), %',
    l('Divide entered rakeback by the same month’s rake and jackpot fees. A zero base has no rate.',
      'Разделите введённый рейкбек на сумму рейка и взносов в джекпот за тот же месяц. При нулевой базе доля не определена.'),
    cash, '100 × 12 / (50 + 10) → 20%', l('Late payments may put the rate above 100%.', 'Из-за выплат за прошлые периоды доля может превышать 100%.'),
    ['money.total', 'money.estimate'], 'frontend/src/lib/money/view.ts', 'frontend/tests/money-view.test.ts');
  add('money', 'estimate', ['Estimated rakeback', 'Оценка рейкбека'], 'Σ (Rake + Jackpot) × Rate',
    l('Apply the configured fixed deal per account until a payment is entered for that room and month.',
      'Примените фиксированную ставку каждого аккаунта, пока за этот месяц и рум не введена выплата.'),
    cash, '(50 + 10) × 20% → 12', payouts, ['reports.rakeback', 'money.total']);
  add('money', 'jackpot', ['Jackpot fee', 'Взнос в джекпот'], 'Σ Jackpot',
    l('Sum the player’s posted jackpot fees. The hand result already accounts for them.',
      'Сложите взносы игрока в джекпот. В результате раздачи они уже учтены.'),
    cash, '0.02 + 0.03 → 0.05', l('Reports combines the fee with rake. Money separates them.', 'В отчётах взнос включён в рейк. В «Деньгах» они разделены.'),
    ['reports.rake', 'money.total'], 'backend/app/money_ledger.py', 'backend/tests/test_money_months.py');
  add('money', 'cash_drop', ['Cash Drop · pots won', 'Cash Drop · выигранные банки'], 'Σ Drop (Won > 0)',
    l('For hands with a room addition to the pot, count positive net results and add the drop amounts of those hands.',
      'Среди раздач с добавкой рума в банк выберите руки с положительным чистым результатом и сложите добавки в этих руках.'),
    cash, '+2, −3, +4 bb · Drop 1, 1, 2 bb → 1 + 2 = 3 bb',
    l('The drop is already in the pot. Do not add it to winnings again.', 'Добавка уже входит в банк. Прибавлять её к выигрышу повторно нельзя.'),
    ['money.drop_share'], 'backend/app/money_ledger.py', 'backend/tests/test_money_months.py');
  add('money', 'drop_share', ['Cash Drop · equal share', 'Cash Drop · равная доля'], 'Σ (Drop / Table size)',
    l('Divide each addition by the recorded table size before summing.', 'Перед суммированием разделите каждую добавку на размер стола из истории.'),
    cash, '6 / 6 + 4 / 2 → 3', l('This is a comparison baseline. It is not a payout.', 'Это ориентир для сравнения. В выплаты он не входит.'),
    ['money.cash_drop'], 'backend/app/money_ledger.py', 'backend/tests/test_money_months.py');
  add('money', 'all_in_ev', ['All-in EV per pot', 'All-in EV по банкам'], 'Σ (Equity × Net pot − Investment)',
    l('Use each pot after rake, its own eligible players and the earliest all-in street among contenders. Returned bets are outside the pot.',
      'Для каждого банка возьмите сумму после рейка, его претендентов и первую улицу их выставления. Возвращённые ставки в банк не входят.'),
    l('Each contested pot with valid cards. Missing or conflicting cards can prevent an adjustment.', 'Каждый оспариваемый банк с корректными картами. Если карты неизвестны или повторяются, корректировка может быть недоступна.'),
    '0.60 × 98 − 50 → +8', l('A river shove and call alone do not require an adjustment. Side pots have separate contenders.',
      'Один олл-ин с коллом на ривере не требует корректировки. У побочных банков отдельные наборы претендентов.'),
    ['reports.won_ev', 'reports.ev_diff'], 'backend/app/moneycore/allin_ev.py', 'backend/tests/test_money_h2n.py');
  add('money', 'interval', ['Win rate · 95% interval', 'Винрейт · интервал 95%'], 'bb/100 ± 1.96 × 100 × s / √N',
    l('Use the sample standard deviation of per-hand bb results, dividing by N − 1 before taking the square root.',
      'Для результатов по рукам в бб возьмите выборочное стандартное отклонение. Сумма квадратов отклонений делится на N − 1 до извлечения корня.'),
    l('At least two hands with the applied filters.', 'Минимум две руки с применёнными фильтрами.'),
    'N = 10 000 · s = 1 · bb/100 = 3 → 3 ± 1.96 → [1.04, 4.96]',
    l('If zero lies inside the interval, this sample does not distinguish the rate from break-even.', 'Если интервал включает ноль, на этой выборке винрейт неотличим от безубыточного.'),
    ['reports.dispersion', 'summary.bb100.Total'], 'backend/app/reports/split.py', 'backend/tests/test_split_variance.py');

  const hits = l('The selected stat’s cases only', 'Только руки из числителя выбранного стата');
  add('popup', 'weak', ['Weak hands', 'Слабые руки'], '100 × Weak / Known, %',
    l('Count low pairs and unpaired hands except those playing the board. Board plays stay in the known denominator.',
      'Учитывайте младшие пары и непарные руки, кроме игры доской. Игра доской остаётся в знаменателе известных рук.'),
    l('Cases with a known category on the measured street.', 'Случаи с известной категорией на выбранной улице.'),
    '10 + 12 → 100 × 22 / 40 = 55%', l('Hidden cards cannot establish a bluff rate. A pair with a draw stays in the pair category.',
      'По скрытым картам нельзя установить долю блефов. Пара с дро остаётся в категории пары.'),
    ['reports.ap_weak', 'field.nothing']);
  add('popup', 'vs_user', ['Against user', 'Против пользователя'], '100 × Cases vs. user / Opportunities vs. user, %',
    l('Restrict the opponent’s stat to decisions against the selected hero accounts.', 'Оставьте в стате соперника решения против выбранных аккаунтов героя.'),
    l('Only the relevant decisions against these accounts.', 'Только подходящие решения против этих аккаунтов.'),
    '8 / 20 → 40%', l('The secondary value is blank for the hero. Open Stats audits the primary value.', 'Для самого героя второе значение пустое. Open Stats проверяет основное значение.'),
    ['field.against_you'], 'backend/app/api/general.py', 'backend/tests/test_general_vs_stored.py');
  add('popup', 'board', ['Board texture', 'Текстура доски'], '100 × Cases on texture / Opportunities on texture, %',
    l('Filter cases and opportunities by the same board condition. An ace-high rainbow flop can appear in both rows.',
      'Примените одинаковое условие доски к действиям и возможностям. Разномастный флоп с тузом может попасть в обе строки.'),
    popup, 'A♠ 8♥ 3♦ → 6 / 10 = 60%', l('Overlapping rows cannot be added.', 'Пересекающиеся строки нельзя суммировать.'), ['popup.sizing']);
  add('popup', 'sizing', ['Bet-size frequency', 'Частота сайзинга'], '100 × Cases in band / Reachable opportunities, %',
    l('Use raise-to totals in bb for opens, multiples for reraises and effective pot percentages for postflop bets. A check can supply an available betting opportunity.',
      'Для опен-рейза берите итоговый размер в бб, для ререйза — кратность повышения, для ставки постфлоп — долю доступного банка. Чек может давать возможность ставки.'),
    l('Hands where this size was reachable with the effective stack.', 'Руки, где размер доступен с учётом эффективного стека.'),
    '5 bb / 10 bb → 50% → (35%, 50%]', l('The upper boundary belongs to the smaller band.', 'Граница относится к меньшему сайзингу.'),
    ['popup.board', 'field.size_share'], 'backend/app/api/general_popup.py', 'backend/tests/test_bet_size_buckets_behaviour.py');
  for (const [key, en, translated, top, bottom, example] of [
    ['won', 'Won hand', 'Выигрыш руки', 'Wins', 'Cases', '10 / 40 → 25%'],
    ['wtsd', 'WTSD', 'WTSD', 'Showdowns', 'Flop actions', '10 / 20 → 50%'],
    ['wsd', 'W$SD', 'W$SD', 'Wins at showdown', 'Showdowns', '6 / 10 → 60%'],
  ]) {
    const matching = key === 'won' ? 'reports.won_hand' : 'postflop.' + key + '.Total';
    add('popup', key, [en, translated], '100 × ' + top + ' / ' + bottom + ', %',
      key === 'won' ? l('Count winners among cases, including hands won before the flop.', 'Считайте победы среди выбранных рук, включая выигранные до флопа.') :
        key === 'wtsd' ? l('Divide showdowns by cases with a flop action.', 'Разделите число вскрытий на число случаев с действием на флопе.') :
          l('Divide wins at showdown by showdowns with a flop action.', 'Разделите победы на вскрытии на число вскрытий с действием на флопе.'),
      hits, example, popup, [matching]);
  }
  for (const [key, translated] of [['Fold', 'Фолд'], ['Call', 'Колл'], ['Raise', 'Рейз'], ['Check', 'Чек'], ['Bet', 'Ставка']]) {
    const title = l(key, translated);
    add('popup', 'next_' + key.toLowerCase(), ['Next decision · ' + key, 'Дальнейшее решение · ' + translated],
      '100 × ' + title + ' / N, %',
      l('Take the first decision after the answer to the measured action. Count this action only where it was available.',
        'Возьмите первое решение после ответа на измеряемое действие. Учитывайте доступность выбранного действия.'),
      l('Decisions offering this action', 'Решения, в которых доступно это действие') + ' · ' + title, '6 / 20 → 30%',
      l('An unraiseable shove can leave only fold and call. Percentages can have different denominators.',
        'Против покрывающего олл-ина могут остаться только фолд и колл. Знаменатели разных действий могут различаться.'),
      ['next.' + key.toLowerCase()], 'backend/app/api/general_popup.py', 'backend/tests/test_action_continuations.py');
  }
  return stats;
}
