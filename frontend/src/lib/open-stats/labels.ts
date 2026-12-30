// Short names for row headings. Column and scope are added by the catalog.
const labels: Record<string, [string, string]> = {
  hands: ['Hands', 'Раздачи'],
  bb100: ['Win rate · bb/100', 'Винрейт · бб/100'],
  vpip: ['VPIP', 'VPIP'],
  pfr: ['PFR', 'PFR'],
  open_raise: ['Open Raise', 'Первый рейз'],
  fold_to_3bet: ['Fold to 3-Bet', 'Фолд на 3-бет'],
  call_open_raise: ['Call Open Raise', 'Колд-колл открытия'],
  three_bet: ['3-Bet', '3-бет'],
  three_bet_ip: ['3-Bet IP', '3-бет в позиции'],
  three_bet_oop: ['3-Bet OOP', '3-бет без позиции'],
  four_bet: ['4-Bet', '4-бет'],
  four_bet_range: ['4-Bet range', 'Диапазон 4-бета'],
  four_bet_fold: ['4-Bet and fold', '4-бет и фолд'],
  fold_to_4bet: ['Fold to 4-Bet', 'Фолд на 4-бет'],
  call_4bet: ['Call 4-Bet', 'Колл 4-бета'],
  five_bet: ['5-Bet', '5-бет'],
  limp: ['Limp', 'Лимп'],
  limp_fold: ['Limp-fold', 'Лимп-фолд'],
  squeeze: ['Squeeze', 'Сквиз'],
  steal: ['Steal', 'Стил'],
  vs_steal_fold: ['Fold vs. steal', 'Фолд на стил'],
  vs_steal_call: ['Call vs. steal', 'Колл стила'],
  vs_steal_3bet: ['3-Bet vs. steal', '3-бет против стила'],
  cbet: ['C-Bet · SRP', 'Контбет · SRP'],
  fold_to_cbet: ['Fold to C-Bet · All raised pots', 'Фолд на контбет · Все банки с рейзом'],
  vs_cbet_raised: ['Facing a flop C-Bet · SRP', 'Ответ на контбет флопа · SRP'],
  vs_cbet_3bet: ['Facing a flop C-Bet · 3-bet pot', 'Ответ на контбет флопа · 3-бет банк'],
  af: ['AF · Aggression factor', 'AF · Фактор агрессии'],
  afq: ['AFq · Aggression frequency', 'AFq · Частота агрессии'],
  donk: ['Donk bet', 'Донк-бет'],
  missed_cbet: ['Missed C-Bet', 'Пропуск контбета'],
  missed_cbet_ip: ['Missed C-Bet IP', 'Пропуск контбета в позиции'],
  missed_cbet_ip_fold: ['Fold after missed C-Bet IP', 'Фолд после пропуска контбета в позиции'],
  missed_cbet_oop: ['Missed C-Bet OOP', 'Пропуск контбета без позиции'],
  missed_cbet_oop_fold: ['Fold after missed C-Bet OOP', 'Фолд после пропуска контбета без позиции'],
  vs_missed_cbet: ['Bet vs. missed C-Bet · IP + OOP', 'Ставка против пропуска контбета · IP + OOP'],
  vs_missed_cbet_bet_ip: ['Bet vs. missed C-Bet IP', 'Ставка в позиции против пропуска контбета'],
  vs_missed_cbet_check_fold_ip: ['Check back, fold IP', 'Чек вдогонку и фолд в позиции'],
  vs_missed_cbet_bet_oop: ['Probe after missed C-Bet', 'Пробная ставка после пропуска контбета'],
  vs_missed_cbet_check_fold_oop: ['Check-fold OOP vs. delayed C-Bet', 'Чек-фолд без позиции против отложенного контбета'],
  wtsd: ['WTSD · Went to showdown', 'WTSD · Выход на вскрытие'],
  wsd: ['W$SD · Won at showdown', 'W$SD · Победа на вскрытии'],
  wwsf: ['WWSF · Won when saw flop', 'WWSF · Победа после выхода на флоп'],
};

const sections: Record<string, [string, string]> = {
  summary: ['Overview', 'Обзор'], preflop: ['Preflop', 'Префлоп'],
  steal: ['Steal and defence', 'Стил и защита'], postflop: ['Postflop', 'Постфлоп'],
  reports: ['Reports', 'Отчёты'], field: ['Field', 'Поле'],
};
const columns: Record<string, string> = { Total: 'Всего', Flop: 'Флоп', Turn: 'Тёрн', River: 'Ривер', Fold: 'Фолд', Call: 'Колл', Raise: 'Рейз' };

export function naming(id: string, ru: boolean) {
  const [section, stat, col] = id.split('.');
  const afterSteal = section === 'steal' && !stat.includes('steal');
  const rowTitle = (afterSteal ? (ru ? 'Стил · ' : 'Steal · ') : '') + labels[stat][ru ? 1 : 0];
  const column = ru ? columns[col] ?? col : col;
  const title = rowTitle + (col === 'Total' || stat === 'vs_missed_cbet' ? '' : ' · ' + column);
  const aliases = [...labels[stat], col, stat.replaceAll('_', ' ')];
  if (stat.includes('cbet')) aliases.push('конбет', 'контбет', 'кбет', 'continuation bet', 'cbet');
  if (stat === 'cbet' && col !== 'Flop') aliases.push('barrel', 'баррель');
  const base = stat.replace('three_bet', '3bet').replace('four_bet', '4bet').replace('five_bet', '5bet').replaceAll('_', '-');
  const slug = (afterSteal ? 'steal-' : '') + base + (col === 'Total' ? '' : '-' + col.toLowerCase());
  return { rowId: section + '.' + stat, section, group: sections[section][ru ? 1 : 0], rowTitle, column, title, aliases, slug };
}
