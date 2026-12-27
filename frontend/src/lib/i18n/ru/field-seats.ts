import type { Dictionary } from '..';

/**
 * The replayer's seat facts and seat popover (docs/specs/FIELD.md §15.1) and the Fish / Reg rules
 * in Settings (§14.5). A player's class (Fish / Reg) is «класс» everywhere, in Settings as on the
 * Field tab and in the replayer.
 */
const entries: Dictionary = {
  // the replayer's seats
  'Seat numbers as of now, not as of this hand.': 'Цифры места на сейчас, а не на момент этой раздачи.',
  '{hands} cash hands in this database, as of now': 'Кэш-раздач в этой базе на сейчас: {hands}',
  '{stat}: no chances yet': '{stat}: возможностей пока нет',
  '{notes} in all': 'всего {notes}',
  'VPIP {vpip}, PFR {pfr}, {hands} cash hands': 'VPIP {vpip}, PFR {pfr}, кэш-раздач: {hands}',
  'Fish / Reg and notes as of now.': 'Фиш / рег и заметки — на сейчас.',
  'class {name}': 'класс {name}',
  'Seat facts failed': 'Не удалось загрузить данные мест',

  // the seat popover
  'Cash numbers, as of now': 'Цифры по кэшу, на сейчас',
  'No cash hands to read.': 'Кэш-раздач для чтения нет.',
  '{name}: class, numbers and notes': '{name}: класс, цифры и заметки',
  'Player class': 'Класс игрока',
  'Class': 'Класс',
  'Open in Names': 'Открыть в «Никах»',

  // Settings › the Fish and Reg rules
  'Rule for {name}': 'Правило для {name}',
  'cash hands in the database': 'кэш-раздач в базе',
  'Stats he must fall within (from–to, inclusive)': 'Статы, в которые он должен попасть (от–до, включительно)',
  'Check at least one stat.': 'Отметьте хотя бы один стат.',
  'Remove rule': 'Убрать правило',
  '{ranges} with {hands}+ hands': '{ranges} при {hands}+ раздачах',
  'and': 'и',
  'Every player with at least the minimum hands whose checked stats all fall within their ranges is a {name}, unless you set his class by hand. A player both rules match is a Reg. Rules read his cash hands in this database, as of now; in tournaments his class comes from his cash hands.':
    'Каждый игрок, у которого не меньше минимума раздач и все отмеченные статы попадают в свои диапазоны, — {name}, если вы не задали ему класс вручную. Игрок, подходящий под оба правила, — рег. Правила читают его кэш-раздачи в этой базе на сейчас; в турнирах класс берётся из его кэш-раздач.',
  'Fish and Reg rules of your own': 'Ваши правила для фишей и регов',
  'Both rules are removed. No rebuild is needed.': 'Оба правила будут удалены. Пересчёт не нужен.',
  '{name} rule': 'Правило «{name}»',
  'No rule': 'Правила нет',
  'Set rule…': 'Задать правило…',
  "A player's class: the one you set by hand; else your Reg rule, then your Fish rule (a player both rules match is a Reg); else the rule above, for players with at least {n} hands; else No type. Rules read his cash hands in this database, as of now, and need no rebuild.":
    'Класс игрока: заданный вручную; иначе ваше правило для регов, затем для фишей (игрок, подходящий под оба, — рег); иначе правило выше, для игроков от {n} раздач; иначе «Без типа». Правила читают его кэш-раздачи в этой базе на сейчас, пересчёт не нужен.',
  "A player's class: the one you set by hand; else your Reg rule, then your Fish rule (a player both rules match is a Reg); else the rule above, for players with its minimum hands; else No type. Rules read his cash hands in this database, as of now, and need no rebuild.":
    'Класс игрока: заданный вручную; иначе ваше правило для регов, затем для фишей (игрок, подходящий под оба, — рег); иначе правило выше, для игроков с его минимумом раздач; иначе «Без типа». Правила читают его кэш-раздачи в этой базе на сейчас, пересчёт не нужен.',
};

export default entries;
