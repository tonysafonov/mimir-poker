import type { Dictionary } from '..';

/** The Field tab's tournament block "Calling all-ins" (components/opponents/ShoveBlock.tsx, lib/opponents/shoves.ts). */
const entries: Dictionary = {
  // the block
  'Calling all-ins': 'Колл олл-инов',
  'Calling all-ins failed': 'Не удалось загрузить коллы олл-инов',
  'These numbers did not refresh: {reason}': 'Цифры не обновились: {reason}',
  'Updating…': 'Обновление…',
  'Try again': 'Повторить',

  // tables
  'By stacks against the shover': 'По стекам против пушера',
  'Whether the caller covers the player who went all-in, is covered by him, or has the same stack.':
    'Покрывает ли коллирующий игрока, пошедшего в олл-ин, покрыт ли им, или стеки равны.',
  'By your depth': 'По вашей глубине',
  "By {name}'s depth": 'По глубине {name}',
  "Each player's own starting stack in big blinds: the stage of the tournament, roughly.":
    'Стартовый стек каждого игрока в больших блайндах: примерно стадия турнира.',
  'Bounty or not': 'Баунти или нет',
  'Whether the tournament has bounties. Bounty sizes are not read.': 'Есть ли в турнире баунти. Размер баунти не учитывается.',
  'Facing a re-shove by your depth': 'Против рипуша по вашей глубине',
  "Facing a re-shove by {name}'s depth": 'Против рипуша по глубине {name}',
  'The first raiser facing an all-in re-raise of his raise, by his own starting stack.':
    'Первый рейзер против олл-ин ререйза на его рейз, по его собственному стартовому стеку.',

  // rows
  'Covers the shover': 'Покрывает пушера',
  'Covered by the shover': 'Покрыт пушером',
  'Equal stacks': 'Стеки равны',
  'Bounty': 'Баунти',
  'No bounty': 'Без баунти',
  'Total': 'Всего',
  'Open your hands of this row': 'Открыть ваши раздачи этой строки',
  "Open {name}'s hands of this row": 'Открыть раздачи {name} этой строки',

  // columns
  'You': 'Вы',
  'Against everyone': 'Против всех',
  'Against your all-ins': 'Против ваших олл-инов',
  "Against {name}'s all-ins": 'Против олл-инов {name}',
  'Your calls facing an all-in: a call or a raise counts, a fold does not.': 'Ваши коллы против олл-ина: считаются колл и рейз, фолд — нет.',
  "{name}'s calls facing an all-in: a call or a raise counts, a fold does not.": 'Коллы {name} против олл-ина: считаются колл и рейз, фолд — нет.',
  "Other players' calls facing an all-in by someone other than you.": 'Коллы других игроков против олл-ина любого игрока, кроме вас.',
  "Other players' calls facing an all-in by someone other than {name}.": 'Коллы других игроков против олл-ина любого игрока, кроме {name}.',
  "Other players' calls facing your all-in.": 'Коллы других игроков против вашего олл-ина.',
  "Other players' calls facing {name}'s all-in.": 'Коллы других игроков против олл-ина {name}.',

  // cells
  '#all-in': ['олл-ин', 'олл-ина', 'олл-инов'],
  'No all-ins faced here.': 'Олл-инов здесь не было.',
  'Too few to read a share: it shows from {min} all-ins faced.': 'Слишком мало, чтобы читать долю: она показывается от {min} олл-инов.',
  '{lo}% to {hi}%': 'от {lo}% до {hi}%',
  '{hits} of {opps}': '{hits} из {opps}',
  'Called {hits} of {opps} all-ins faced.': 'Колл {hits} из {opps} олл-инов.',
  'Called {hits} of {opps} all-ins faced. 95% interval: {band}.': 'Колл {hits} из {opps} олл-инов. 95% интервал: {band}.',

  // notes
  "The field is not split by type in tournaments; depth is each player's own starting stack.":
    'В турнирах поле не делится по типам; глубина — собственный стартовый стек каждого игрока.',
  'No all-ins faced in these hands.': 'В этих раздачах олл-инов не было.',
  'No open all-ins faced in these hands.': 'В этих раздачах никто не открывался олл-ином.',
  'Bet numbers are being filled in: {n} of your hands are not counted yet.': 'Цифры по бетам ещё заполняются: ваших раздач пока не посчитано: {n}.',
  "Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.": 'Цифры по бетам ещё заполняются: раздач {name} пока не посчитано: {n}.',
};

export default entries;
