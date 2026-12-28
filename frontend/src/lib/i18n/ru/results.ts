import type { Dictionary } from '..';

/** Results tab: the answer, "Where it comes from", the tournament money (lib/results/, components/results/). */
const entries: Dictionary = {
  'Shared hands use different currencies.': 'В общих раздачах разные валюты.',
  'These hands use different currencies. Totals are shown in bb.': 'В раздачах разные валюты. Итоги показаны в bb.',
  'bb/100': 'bb/100',
  'EV bb/100': 'EV bb/100',
  // the answer
  'Win rate': 'Винрейт',
  '95%: {range}': '95%: {range}',
  'Too few hands for a range.': 'Слишком мало раздач для интервала.',
  '{sample} The whole 95% range is above zero.': '{sample} Весь 95% интервал выше нуля.',
  '{sample} The whole 95% range is below zero.': '{sample} Весь 95% интервал ниже нуля.',
  "{sample} The 95% range holds zero: this win rate can't be told from break-even yet.":
    '{sample} 95% интервал включает ноль: этот винрейт пока не отличить от игры в ноль.',
  'What these hands won, after rake.': 'Сколько выиграли эти раздачи, после рейка.',
  'All-in EV {ev}: the result with every all-in at its equity. The difference is the cards, not the play.':
    'Олл-ин EV {ev}: результат, если каждый олл-ин сыграл по эквити. Разница — это карты, а не игра.',
  '{source}: its band is a win rate. In money the stakes mix in, so it has no amount.':
    '{source}: полоса — это винрейт. В деньгах смешаны лимиты, поэтому суммы у неё нет.',
  'Show in bb': 'Показать в bb',
  // tournaments
  '{source}: compared on the hand graph below, not on the tournament money.':
    '{source}: сравнение — на графике раздач ниже, не на деньгах турниров.',
  'By hands, in bb': 'По раздачам, в bb',
  'All-in antes only': 'Только олл-ины из-за анте',
  'Without all-in antes': 'Без олл-инов из-за анте',
  'In {count} of {total} hands, everyone was all-in from the ante. Only the first row excludes them.':
    'В {count} из {total} раздач у всех игроков весь стек ушёл на анте. Эти раздачи исключены только из первой строки.',
  'A chip is worth a different amount in every tournament, so the hands are counted in big blinds.':
    'Фишка стоит по-разному в каждом турнире, поэтому раздачи считаются в больших блайндах.',
  'Money of whole tournaments in {currency}, those with a stated result. An ROI reads as good or bad only from {count} paid tournaments.':
    'Деньги целых турниров в {currency}, у которых известен результат. ROI можно читать как хороший или плохой только от {count} платных турниров.',
  'Each tournament in {currency}, first played first; a row is what happened, not a reading.':
    'Каждый турнир в {currency}, по порядку игры; строка — это то, что случилось, а не оценка.',
  'One row per tournament: buy-in, place, net won': 'Строка на каждый турнир: бай-ин, место, чистый выигрыш',
  // where I lose
  'Where it comes from': 'Откуда результат',
  by: 'по',
  'Short view': 'Кратко',
  Hour: 'Час',
  'bb/100, 95% range': 'bb/100, 95% интервал',
  'Won, bb': 'Выиграно, bb',
  'Muted rows: {hint}': 'Приглушённые строки: {hint}',
  'This report has no ranges: the dots show the win rate alone.': 'В этом отчёте нет интервалов: точки показывают только винрейт.',
  '{source}: no hands to compare in this breakdown.': '{source}: в этой разбивке нет раздач для сравнения.',
  'The hollow band above each bar: {source}, its 95% range on the same scale; the tick is its win rate.':
    'Полая полоса над каждой строкой: {source}, его 95% интервал в той же шкале; риска — его винрейт.',
  'Tournament format: money per tournament': 'Формат турнира: деньги по турнирам',
  'Buy-in range: money per tournament': 'Диапазон бай-инов: деньги по турнирам',
  'Bounty or not: money per tournament': 'С баунти или без: деньги по турнирам',
  'Turbo, hyper or regular: money per tournament': 'Турбо, гипер или обычные: деньги по турнирам',
  'Starting stack in big blinds, in bb': 'Стартовый стек в больших блайндах, в bb',
  'Predefined hole-card groups, in bb': 'Заданные группы карманных карт, в bb',
  'Local start hour of the hand, in bb': 'Местный час начала раздачи, в bb',
  'Local start day of the hand, in bb': 'Местный день начала раздачи, в bb',
  'One row per calendar month played, in bb': 'Строка на каждый сыгранный месяц, в bb',
  'One row per year played, in bb': 'Строка на каждый сыгранный год, в bb',
  'No win rate': 'Нет винрейта',
  'bb/100 {rate}, no range': 'bb/100 {rate}, без интервала',
  'bb/100 {rate}, 95% range {low} to {high}': 'bb/100 {rate}, 95% интервал от {low} до {high}',
  ' (95% {low} to {high})': ' (95% от {low} до {high})',
  '{source}: {rate} bb/100{range}, {hands}': '{source}: {rate} bb/100{range}, {hands}',
};

export default entries;
