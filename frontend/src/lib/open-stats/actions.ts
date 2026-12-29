// Each entry names what the player did and when they could do it.
// The identifiers come from the backend registry, including position-specific exceptions.
type Action = [string, string, string, string];

const rules: Record<string, Action> = {
  V01: ['Voluntary calls or raises', 'Preflop decisions, excluding walks', 'Добровольные коллы и рейзы', 'Решения на префлопе без уоков'],
  V02: ['Raises', 'Preflop decisions with a legal raise', 'Рейзы', 'Решения на префлопе, когда можно повысить'],
  P01: ['First raises, including isolation raises', 'Decisions before any raise with a raise available', 'Первые рейзы, включая изоляцию лимперов', 'Решения до первого рейза с возможностью повысить'],
  P02: ['Opening raises from BTN or SB', 'Unopened pots with a raise available', 'Открытия рейзом с BTN или SB', 'До вас все сфолдили, можно повысить'],
  P03: ['Folds after raising first', 'Direct replies to a 3-bet, excluding squeezes', 'Фолды первого рейзера', 'Прямые ответы на 3-бет без сквизов'],
  P04: ['Folds to a 3-bet', 'Direct replies after opening an unopened pot', 'Фолды на 3-бет', 'Прямые ответы после открытия без лимперов'],
  P05: ['Folds to a blind’s 3-bet', 'Direct replies to a blind after opening first in', 'Фолды на 3-бет с блайндов', 'Прямые ответы блайнду после открытия без лимперов'],
  P06: ['Cold calls', 'First decisions facing an open with no caller yet', 'Колд-коллы', 'Первые решения против открытия без коллов до вас'],
  P07: ['3-bets including squeezes', 'Exactly one raise and a legal reraise', '3-беты со сквизами', 'Ровно один рейз, можно повысить'],
  P08: ['Direct 3-bets', 'Direct responses to the first raiser with a reraise available', 'Прямые 3-беты', 'Прямые ответы на первый рейз с возможностью повысить'],
  P09: ['Direct 3-bets in position', 'Direct reraise available in position against all voluntary entrants', 'Прямые 3-беты в позиции', 'Возможности прямого ререйза в позиции на всех добровольно вложившихся'],
  P10: ['Direct 3-bets out of position', 'Direct reraise available out of position against all voluntary entrants', 'Прямые 3-беты без позиции', 'Возможности прямого ререйза без позиции против всех добровольно вложившихся'],
  P11: ['BB reraises against SB', 'Direct reraise available in BB against SB', 'Ререйзы BB против SB', 'Возможности прямого ререйза на BB против SB'],
  P12: ['BB reraises against EP through BTN', 'Direct reraise available in BB against a non-blind', 'Ререйзы BB против EP–BTN', 'Возможности прямого ререйза на BB против игрока вне блайндов'],
  P13: ['4-bets by the first raiser', 'Direct replies to a 3-bet with a legal reraise', '4-беты первого рейзера', 'Прямые ответы на 3-бет с возможностью повысить'],
  P14: ['4-bets after a steal', 'After opening first in, a legal 4-bet against any 3-bettor', '4-беты после стила', 'Возможности 4-бета после стила против любого 3-беттора'],
  P15: ['4-bets against a blind', 'After opening first in, a legal 4-bet against a blind', '4-беты против блайнда', 'Возможности 4-бета после стила против блайнда'],
  P16: ['Folds to a 5-bet', 'Replies after raising first and 4-betting', 'Фолды на 5-бет', 'Ответы после первого рейза и 4-бета'],
  P17: ['Folds to a 5-bet after stealing', 'Replies to a 5-bet after a steal and a 4-bet', 'Фолды на 5-бет после стила', 'Ответы на 5-бет после стила и 4-бета'],
  P18: ['Folds to a 5-bet after stealing', 'Replies to a 5-bet after 4-betting a blind’s 3-bet', 'Фолды на 5-бет после стила', 'Ответы на 5-бет после 4-бета против блайнда'],
  P19: ['Folds to a 4-bet', 'Direct replies to a 4-bet after a direct 3-bet', 'Фолды на 4-бет', 'Прямые ответы на 4-бет после прямого 3-бета'],
  P20: ['Calls of a 4-bet', 'Replies to a 4-bet after any 3-bet', 'Коллы 4-бета', 'Ответы на 4-бет после любого 3-бета'],
  P21: ['5-bets', 'Legal reraises against a 4-bet after a direct 3-bet', '5-беты', 'Возможности повысить против 4-бета после прямого 3-бета'],
  P22: ['Limps', 'Decisions outside the blinds where a limp was possible', 'Лимпы', 'Решения вне блайндов, когда можно сыграть лимп'],
  P23: ['Folds by a limper', 'Replies to the first raise after limping, before a reraise', 'Фолды лимпера', 'Ответы на первый рейз после лимпа до ререйза'],
  P24: ['Squeezes', 'First decision facing one raise and callers with a reraise available', 'Сквизы', 'Первые решения против рейза и колла с возможностью повысить'],
  C01: ['Flop bets by the only preflop raiser', 'Flops where that raiser could check or bet', 'Ставки единственного префлоп-рейзера на флопе', 'Флопы с выбором между чеком и ставкой у рейзера'],
  C02: ['Second barrels', 'Turn opening decisions after a flop c-bet was called without a raise', 'Вторые баррели', 'Решения чек или бет на тёрне после колла контбета без рейзов'],
  C03: ['Third barrels', 'River opening decisions after two called barrels and no raises', 'Третьи баррели', 'Решения чек или бет на ривере после двух баррелей с коллами без рейзов'],
  C04: ['Folds to a flop bet', 'Direct replies to the last preflop raiser’s bet after calling that raise', 'Фолды на флопе', 'Прямые ответы на ставку последнего префлоп-рейзера после колла его рейза'],
  C05: ['Folds to a second barrel', 'Direct replies after calling the same raiser’s flop bet without a raise', 'Фолды на второй баррель', 'Прямые ответы на тёрне после колла ставки того же рейзера без рейзов'],
  C06: ['Folds to a third barrel', 'Direct replies after calling both barrels by the same raiser without a raise', 'Фолды на третий баррель', 'Прямые ответы на ривере после колла двух баррелей одного рейзера без рейзов'],
  C12: ['Leads into the preflop aggressor', 'Opening decisions by the caller before the raiser acts', 'Ставки до хода префлоп-агрессора', 'Решения чек или бет у коллера до хода рейзера'],
  C13: ['Turn leads', 'Opening decisions before the flop aggressor after calling the last flop bet or raise', 'Донки на тёрне', 'Решения до хода агрессора после колла последней ставки или рейза флопа'],
  C14: ['River leads', 'Opening decisions before the turn aggressor after calling the last turn bet or raise', 'Донки на ривере', 'Решения до хода агрессора после колла последней ставки или рейза тёрна'],
  M01: ['Checks by the sole preflop raiser', 'Flop openings where a bet was possible', 'Чеки единственного префлоп-рейзера', 'Решения на флопе с возможностью поставить первым'],
  M02: ['Checks back', 'The sole raiser can bet the flop in position', 'Чеки вдогонку', 'Возможности контбета флопа в позиции'],
  M03: ['Checks out of position', 'The sole raiser can bet the flop out of position', 'Чеки без позиции', 'Возможности контбета флопа без позиции'],
  M04: ['Folds on the turn', 'Replies to a turn lead after checking back the flop as raiser', 'Фолды на тёрне', 'Ответы на ставку тёрна после чека вдогонку на флопе в роли рейзера'],
  M05: ['Check-folds on the flop', 'Replies to a flop bet after checking as the out-of-position raiser', 'Чек-фолды флопа', 'Ответы на ставку флопа после чека рейзера без позиции'],
  N01: ['Flop bets in position', 'Caller can bet after the sole raiser checks', 'Ставки в позиции на флопе', 'Возможности коллера поставить после чека рейзера'],
  N02: ['Turn folds by the caller', 'Replies to a delayed c-bet after checking back the flop', 'Фолды коллера на тёрне', 'Ответы на отложенный контбет после чека вдогонку'],
  N03: ['Turn leads by the caller', 'Opening decisions out of position after the flop checks through', 'Ставки коллера на тёрне', 'Возможности поставить без позиции после кругового чека флопа'],
  N04: ['Turn check-folds', 'Replies to the raiser after checking flop and turn out of position', 'Чек-фолды тёрна', 'Ответы рейзеру после чека флопа и тёрна без позиции'],
};

export function actionRatio(row: string, ru: boolean): [string, string] {
  const rule = rules[row];
  if (rule) return ru ? [rule[2], rule[3]] : [rule[0], rule[1]];
  const blind = row.startsWith('P25') ? 'SB' : 'BB';
  const vs = row.startsWith('P25') ? 'BTN' : 'BTN / SB';
  const fold = ['C15', 'C09'].includes(row) || row.endsWith('F');
  const call = ['C07', 'C10'].includes(row) || row.endsWith('C');
  const action = fold ? (ru ? 'Фолды' : 'Folds') : call ? (ru ? 'Коллы' : 'Calls') : ru ? 'Рейзы' : 'Raises';
  if (/^P2[56][FCR]$/.test(row)) return [action, ru ? 'Прямые ответы ' + blind + ' на открытие ' + vs : 'Direct ' + blind + ' replies to an open by ' + vs];
  if (!/^C(0[789]|1[015])$/.test(row)) throw new Error('Missing Open Stats ratio ' + row);
  const pot = ['C09', 'C10', 'C11'].includes(row) ? '3-Bet' : 'SRP';
  return [action, pot + (ru ? ' · Прямые ответы на ставку агрессора на флопе' : ' · Direct replies to the aggressor’s flop bet')];
}
