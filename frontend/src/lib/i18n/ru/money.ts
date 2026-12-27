import type { Dictionary } from '..';

/** Results › Rake and rakeback, the Money tab, payouts and rakeback deals (lib/money/, components/money/). */
const entries: Dictionary = {
  // the block
  'Jackpot fee': 'Сбор в джекпот',
  '≈ {amount} est.': '≈ {amount}, оценка',
  '#entry': ['запись', 'записи', 'записей'],
  'Hidden': 'Скрыто',
  // Curve | Months
  'Bonus': 'Бонус',
  'Both': 'Оба',
  'Add a payout': 'Добавить выплату',
  'Tournament payouts, not in these totals: {n}': 'Турнирные выплаты, не входят в эти итоги: {n}',
  // the payout form
  'Payout': 'Выплата',
  'Kind': 'Вид',
  'For': 'Для',
  'No hero account in this room': 'В этом руме нет вашего аккаунта',
  // rakeback deals
  'I enter amounts': 'Вношу суммы',
  'Fixed %': 'Фиксированный %',
  'How {room} pays': 'Как платит {room}',
  // Format (the filter bar, Results' breakdown)
  'format': 'формат',
  'All formats': 'Все форматы',
  'Fast-fold tables (Rush & Cash, Zoom) or regular ones': 'Fast fold столы (Rush & Cash, Zoom) или обычные',
  // Home
  // hand chips
  'Cash Drop': 'Cash Drop',
  'Cash Drop: the room added {amount} to this pot': 'Cash Drop: рум добавил {amount} в этот банк',
  'Cash Drop: the room added money to this pot': 'Cash Drop: рум добавил деньги в этот банк',
  'Cashout': 'Кэшаут',
  'Cashout: a player took his all-in equity as money (EV Cashout)': 'Кэшаут: игрок забрал эквити своего олл-ина деньгами (EV Cashout)',
  // Where it comes from: money columns, Total, rakeback
  'Rake bb/100': 'Рейк bb/100',
  'Rake taken from the pots won (the jackpot fee apart)': 'Рейк, взятый из выигранных банков (без сбора в джекпот)',
  'Won + the rakeback and bonuses entered': 'Выигрыш + внесённые рейкбек и бонусы',
  'CSV': 'CSV',
  'Rakeback entered ÷ (rake + jackpot fee) of the same hands.': 'Внесённый рейкбек ÷ (рейк + сбор в джекпот) тех же раздач.',
  'for earlier months?': 'за прошлые?',
  '{room} is on a fixed {pct} % deal: the Rakeback stat counts its rakeback, so an amount here is a bonus.':
    'У {room} фиксированная сделка {pct} %: её рейкбек считает стат Rakeback, поэтому сумма здесь — бонус.',
  'Rake + jackpot fee {rake} · Rakeback {rakeback}': 'Рейк + сбор в джекпот {rake} · рейкбек {rakeback}',
  // the Money tab
  'The rakeback entered is more than this month’s rake and jackpot fee: is it for earlier months?':
    'Внесённый рейкбек больше рейка и сбора в джекпот этого месяца: может, он за прошлые месяцы?',
  'The calendar month of the hand start: the UTC time plus the room’s clock shift (Settings › Room clocks), as the Month breakdown on Results.':
    'Календарный месяц начала раздачи: время UTC плюс сдвиг часов рума (Настройки › Часы румов), как в разбивке по месяцам в «Результатах».',
  'A fixed deal: (rake + jackpot fee) × the percent, as the Rakeback stat counts. An estimate until you enter the amount.':
    'Фиксированная сделка: (рейк + сбор в джекпот) × процент, как считает стат Rakeback. Оценка, пока вы не внесёте сумму.',
  'Add a payout for {month}': 'Добавить выплату за {month}',
  'The year': 'Год',
  'Rooms': 'Румы',
  'How they pay': 'Как платят',
  'Rakeback in the year': 'Рейкбек за год',
  'A fixed deal shows a grey estimate until you enter the amount, counts in the Stats tab’s Rakeback stat, and takes only bonuses here.':
    'Фиксированная сделка показывает серую оценку, пока вы не внесёте сумму, учитывается в стате Rakeback «Статистики», и для неё здесь вносятся только бонусы.',
  '{rakeback} of {paid} = {pct} %': '{rakeback} из {paid} = {pct} %',
  '≈ {amount} est., not entered': '≈ {amount}, оценка, не внесено',
  'No rakeback entered': 'Рейкбек не внесён',
  'Cash Drops {won} of {pots} won, {amount} (even ≈ {share})': 'Cash Drop: выиграно {won} из {pots}, {amount} (поровну ≈ {share})',
  'No hero account': 'Нет аккаунта героя',
  "Couldn't load the money: {message}": 'Не удалось загрузить деньги: {message}',
  'Tournament money is on Results with the Tournament session type.': 'Турнирные деньги — в «Результатах» с типом сессий «Турниры».',
  'Money shows your cash games only, also while the filter is on tournaments.': 'Деньги показывают только кэш, даже когда в фильтре выбраны турниры.',
  'Tournament results are on Results': 'Результаты турниров — во вкладке «Результаты»',
  '(tournaments not yet)': '(турниров пока нет)',
  'Add payout': 'Добавить выплату',
  'The year by month, room and currency, with the amounts entered': 'Год по месяцам, румам и валютам, с внесёнными суммами',
  'This database has no hero account, so there is no money of yours to show.': 'В этой базе нет аккаунта героя, поэтому показывать нечего.',
  'Set your hero accounts': 'Указать аккаунты героя',
  'No cash hands or payouts in {year}.': 'В {year} нет кэш-раздач и выплат.',
  'No rakeback entered: Total is Won.': 'Рейкбек не внесён: итог равен выигрышу.',
  '{room}: a fixed deal': '{room}: фиксированная сделка',
  '{room} has {amounts} entered. With a fixed deal the Rakeback stat counts its rakeback from the percent, so these amounts would count twice. Keep them as bonuses, or delete them?':
    'Для {room} внесено: {amounts}. При фиксированной сделке стат Rakeback считает рейкбек по проценту, и эти суммы учитывались бы дважды. Оставить их как бонусы или удалить?',
  '#rakeback amount': ['сумма рейкбека', 'суммы рейкбека', 'сумм рейкбека'],
  'Delete them': 'Удалить',
  'Keep as bonuses': 'Оставить как бонусы',
  // Settings: moved
  'Rakeback and bonuses': 'Рейкбек и бонусы',
  'Payouts': 'Выплаты',
  '{title} moved to {place}.': '{title} теперь в разделе {place}.',
};

export default entries;
