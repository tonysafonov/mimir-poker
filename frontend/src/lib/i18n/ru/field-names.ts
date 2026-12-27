import type { Dictionary } from '..';

/**
 * The Field tab's Names part: the list, the name's panel (card, marker, dated notes, next to the
 * field, sizes), the rail's notes and "Add To Player Note" (docs/specs/FIELD.md §14). Entries also
 * found in opponents.ts keep the same translation.
 */
const entries: Dictionary = {
  'Low confidence': 'Низкая уверенность',
  'Medium confidence': 'Средняя уверенность',
  'High confidence': 'Высокая уверенность',
  'Based only on 6-max cash hands. Medium from 50, high from 100.': 'Ориентир по числу рук в кэше 6-max. Средняя от 50 рук, высокая от 100.',
  // the part and the list
  'Names': 'Ники',
  '{names} {word} in these hands, {readable} with a sample worth reading': '{names} {word} в этих раздачах, с выборкой, которую стоит читать: {readable}',
  'Find any player…': 'Найти любого игрока…',
  'Hide names': 'Скрыть ники',
  'Show names': 'Показать ники',
  'No hands match the filter, so there are no opponents to read.': 'Под фильтр не попала ни одна раздача, поэтому читать некого.',
  'Names are listed for up to {max} hands at a time, and this filter holds {hands}. Pick the last session or a shorter date range, or find a player by name.':
    'Ники показываются максимум для {max} раздач за раз, а в этом фильтре {hands}. Выберите последнюю сессию или период короче либо найдите игрока по нику.',
  "Couldn't load the names.": 'Не удалось загрузить ники.',
  'No name matches.': 'Ни один ник не подходит.',
  "GG Network changes names every session or two: a name's numbers describe that name only, and most have few hands.":
    'GG Network меняет ники каждую сессию-другую: цифры ника описывают только этот ник, и у большинства мало раздач.',
  "{rooms} change names every session or two: a name's numbers describe that name only, and most have few hands.":
    '{rooms} меняют ники каждую сессию-другую: цифры ника описывают только этот ник, и у большинства мало раздач.',
  "Names on {rooms} change every session or two: a name's numbers describe that name, not a person. The field above reads seats, so it holds.":
    'Ники на {rooms} меняются каждую сессию-другую: цифры ника описывают ник, а не человека. Поле выше читает места, поэтому ему это не мешает.',
  'Fish and Reg from cash hands.': 'Фиши и реги — по кэш-раздачам.',
  'One name: class, notes, numbers next to the field.': 'Один ник: класс, заметки, цифры рядом с полем.',
  'Opponent': 'Оппонент',

  // columns and the type filter
  'The newest note: its date and first line. Faint when it is old.': 'Последняя заметка: дата и первая строка. Бледная, если старая.',
  'No type': 'Без типа',
  'All types': 'Все типы',
  'Names under {n} hands may show as Fish here.': 'Ники меньше чем с {n} раздачами здесь могут показываться как фиши.',
  'Names with few hands may show as Fish here.': 'Ники с малым числом раздач здесь могут показываться как фиши.',
  'Set by hand': 'Вручную',
  'By your rule': 'По вашему правилу',
  'By the reg rule': 'По правилу регов',
  "Reg or Fish: set by hand (pin), by a Fish or Reg rule of yours, or by your reg rule (Settings › Regular) for names with at least {n} hands. Other names are No type, as on the Field.":
    'Рег или фиш: вручную (булавка), по вашему правилу для фишей или регов либо по правилу регов (Настройки › Рег) для ников от {n} раздач. Остальные ники — «Без типа», как в «Поле».',
  'By class as the Field counts it: set by hand, by a rule of yours, or by your reg rule.': 'По классу, как его считает «Поле»: вручную, по вашему правилу или по правилу регов.',
  '{marker}: your {marker} rule matches him.': '{marker}: он подходит под ваше правило «{marker}».',
  '{marker}: your reg rule, over his cash hands (nothing set by hand, no rule of yours matched).': '{marker}: по правилу регов, по его кэш-раздачам (вручную ничего не задано, ваши правила не подошли).',
  'No type (under {n} hands)': 'Без типа (меньше {n} раздач)',
  'No type (too few hands)': 'Без типа (слишком мало раздач)',
  '{type} · set by hand': '{type} · вручную',
  '{type} · by your rule': '{type} · по вашему правилу',
  'Could not set the player class': 'Не удалось задать класс игрока',
  'No class set by hand': 'Класс вручную не задан',
  'No rule assigned a class. You can set one by hand.': 'Правила не определили тип игрока. Его можно задать вручную.',
  'VPIP, PFR and your custom rules use cash hands at all table sizes in this database.': 'VPIP, PFR и ваши собственные правила учитывают кэш-раздачи из этой базы за столами любого размера.',
  '{marker}: set by hand.': '{marker}: поставлена вручную.',
  'Won from you': 'Выиграл у вас',
  'What this name won from you in these hands. Plus: he took money from you; minus: you took it from him.':
    'Сколько этот ник выиграл у вас в этих раздачах. Плюс — он забрал деньги у вас, минус — вы у него.',
  "What this name's all-ins paid above (+) or below (−) their equity.": 'Сколько олл-ины этого ника принесли сверх (+) или ниже (−) эквити.',
  'Aggression': 'Агрессия',
  'Win rate, bb/100': 'Винрейт, bb/100',
  'Without showdown, bb/100': 'Без шоудауна, bb/100',
  'Rake, bb/100': 'Рейк, bb/100',
  'Swing, bb': 'Разброс, bb',
  "Standard deviation of a hand's result, in big blinds.": 'Стандартное отклонение результата раздачи, в больших блайндах.',
  '#note': ['заметка', 'заметки', 'заметок'],
  '{n} {notes}': '{n} {notes}',

  // the panel's header
  'Hands in this filter': 'Раздач в этом фильтре',
  "Not in this filter's names list.": 'Нет в списке ников этого фильтра.',
  'Hands in this database': 'Раздач в базе',
  'His tournament hands in this database.': 'Его турнирные раздачи в этой базе.',
  'His cash hands in this database.': 'Его кэш-раздачи в этой базе.',
  'Cash hands for VPIP / PFR': 'Кэш-раздач для VPIP / PFR',
  'VPIP / PFR, cash': 'VPIP / PFR, кэш',
  '95% interval {band}': '95% интервал {band}',
  '{n} chances': 'возможностей: {n}',
  'First seen': 'Впервые в игре',
  'What he won from your accounts in every hand you shared, in this database. Minus: you won from him. 95% interval in brackets.':
    'Сколько он выиграл у ваших аккаунтов во всех общих раздачах этой базы. Минус — выиграли вы. В скобках 95% интервал.',
  'Counted in cash hands only.': 'Считается только по кэш-раздачам.',
  'No hands with you.': 'Общих раздач нет.',
  '[{lo} to {hi}]': '[от {lo} до {hi}]',
  'over 1 shared hand': 'за 1 общую раздачу',
  'over {n} shared hands': 'общих раздач: {n}',
  'No tournament hands of this name in this database.': 'У этого ника нет турнирных раздач в этой базе.',
  'No cash hands of this name in this database.': 'У этого ника нет кэш-раздач в этой базе.',
  'No cash hands to type him from.': 'Нет кэш-раздач, чтобы определить его тип.',
  'This player is no longer in the database.': 'Этого игрока больше нет в базе.',
  'Open player stats': 'Открыть статистику игрока',
  'Open this player’s overall stats with the current filter. Hover or click an action to see how often they took it against you.':
    'Открыть общую статистику игрока с текущим фильтром. Наведите курсор на частоту действия или нажмите на неё, чтобы увидеть, как часто игрок так действовал против вас.',

  // the marker picker
  'Could not set the colour marker': 'Не удалось поставить цветную метку',

  // notes
  'Notes': 'Заметки',
  'No notes yet.': 'Заметок пока нет.',
  'Add note': 'Добавить заметку',
  'What you saw him do': 'Что вы за ним заметили',
  'Save (Ctrl+Enter)': 'Сохранить (Ctrl+Enter)',
  'Edit note': 'Изменить заметку',
  'Delete note': 'Удалить заметку',
  'Delete this note?': 'Удалить эту заметку?',
  'Could not save the note': 'Не удалось сохранить заметку',
  'Could not delete the note': 'Не удалось удалить заметку',
  'The notes did not load: {reason}': 'Заметки не загрузились: {reason}',
  'Show all': 'Показать все',
  'Show less': 'Свернуть',
  'From hand {id}': 'Из раздачи {id}',
  'Open the hand': 'Открыть раздачу',
  'Written in another database: open it there.': 'Написана в другой базе: откройте её там.',
  '{n} more in Names': 'ещё {n} в Никах',
  'Undated, from before notes had dates': 'Без даты, из времён до дат у заметок',
  '{n} {unit} ago': '{n} {unit} назад',
  'Written {age}': 'Написана {age}',
  'Notes failed': 'Заметки не загрузились',
  'Saving the note failed': 'Не удалось сохранить заметку',
  'Deleting the note failed': 'Не удалось удалить заметку',
  'The player card failed': 'Карточка игрока не загрузилась',

  // next to the field
  'Next to the field': 'Рядом с полем',
  'Him': 'Он',
  'Against you': 'Против вас',
  'All opponents': 'Все оппоненты',
  'Stat': 'Стат',
  "{name}'s own hands over the filter's scope.": 'Собственные раздачи {name} в рамках фильтра.',
  'The same numbers counted only where he played against you.': 'Те же цифры, посчитанные только там, где он играл против вас.',
  'Opponents at your tables of his type, over the same scope.': 'Оппоненты его типа за вашими столами, в тех же рамках.',
  'Every opponent at your tables, over the same scope.': 'Все оппоненты за вашими столами, в тех же рамках.',
  'Worth a look': 'Стоит посмотреть',
  'Worth a look: the 95% intervals of his number and of {column} do not overlap.': 'Стоит посмотреть: 95% интервалы его цифры и «{column}» не пересекаются.',
  "Worth a look: his number's interval does not overlap the field's. Hover a number for its interval.":
    'Стоит посмотреть: интервал его цифры не пересекается с интервалом поля. Наведите на цифру, чтобы увидеть интервал.',
  '{what} did not load: {reason}': '{what}: не загрузилось ({reason})',
  'His numbers': 'Его цифры',
  "The field's numbers": 'Цифры поля',
  'Tournament hands: Him and Against you count his tournament hands; the field is not split by type here, because your reg rule reads cash hands.':
    'Турнирные раздачи: «Он» и «Против вас» считают его турнирные раздачи; поле здесь не делится по типам, потому что правило регов читает кэш-раздачи.',
  "His hands under the filter's date, stakes, game, mode and room only: the situation steps describe your play, not his. The field columns are every opponent at your tables over the same scope.":
    'Его раздачи только по дате, лимитам, игре, режиму и руму из фильтра: шаги ситуации описывают вашу игру, а не его. Столбцы поля — все оппоненты за вашими столами в тех же рамках.',

  // what he showed by size
  'What he showed by size': 'Что он показал по размерам',
  'Every hand of this name in the database, whatever the filter: names are short-lived.': 'Все раздачи ника в базе, без фильтра: ники живут недолго.',
  'His bets': 'Его беты',
  'His answers to bets': 'Его ответы на беты',
  'size table|Bets': 'Беты',
  'size table|Faced': 'Встретил',
  'Bets of this size he answered': 'Беты такого размера, на которые он отвечал',
  'Everyone folded': 'Все сбросили',
  'Everyone folded to his bet: it took the pot at once.': 'На его бет все сбросили: банк забран сразу.',
  'What he showed': 'Что показал',
  'What he showed when his bet was called and went to showdown.': 'Что он показал, когда его бет заколлировали и дошло до шоудауна.',
  'Never called': 'Ни разу не заколлировали',
  'No bets and no answers to bets on this street.': 'На этой улице нет ни бетов, ни ответов на беты.',
  'No bets on this street.': 'На этой улице бетов нет.',
  'He faced no bets on this street.': 'На этой улице против него не ставили.',
  'All sizes': 'Все размеры',
  '{hits} of {n}': '{hits} из {n}',
  '{count}: too few to show a share (under {min}).': '{count}: слишком мало для доли (меньше {min}).',
  '{count}; 95% interval in brackets.': '{count}; в скобках 95% интервал.',
  'Bet numbers are being filled in: {n} of his hands are not counted yet.': 'Цифры бетов ещё заполняются: его раздач пока не посчитано: {n}.',
  'Only his called bets show his cards.': 'Карты видны только у его бетов, которые заколлировали.',
  'These numbers did not refresh: {reason}': 'Цифры не обновились: {reason}',
  "The name's sizes failed": 'Размеры ника не загрузились',

  // Add To Player Note
  "A new dated note with your text and this hand's history, linked to the hand.": 'Новая заметка с датой: ваш текст и история этой раздачи, со ссылкой на раздачу.',
  'A note holds {max} characters: the hand history is cut to fit. The note still opens the hand.':
    'В заметку помещается {max} символов: история раздачи обрезана. Заметка всё равно открывает раздачу.',

  // errors
  'This version of the server does not answer that yet: restart Mimir Poker.': 'Эта версия сервера пока на это не отвечает: перезапустите Mimir Poker.',
  'The server did not answer. Is Mimir Poker still running?': 'Сервер не ответил. Mimir Poker ещё запущен?',
  'The server could not read this filter.': 'Сервер не смог прочитать этот фильтр.',
  'The server failed while counting. Try again; if it keeps failing, the log says why.': 'Сервер сбился при подсчёте. Попробуйте ещё раз; если повторится, причина есть в логе.',

  // the type filter's marker items, the folded list, the panel (FIELD.md §14.1, §14.3)
  'The list is folded: names here last a session or two.': 'Список свёрнут: ники здесь живут сессию-другую.',
  'Counted by the names list, which is not loaded for this filter (folded, or too many hands).':
    'Считается по списку ников, а он для этого фильтра не загружен (свёрнут или раздач слишком много).',
  'none': 'нет',
  'not counted': 'не посчитано',
  'This account': 'Этот аккаунт',
  "Worth a look: this account's interval does not overlap the field's. Hover a number for its interval.":
    'Стоит посмотреть: интервал этого аккаунта не пересекается с интервалом поля. Интервал — в подсказке у цифры.',
  'What this account showed by size': 'Что показал этот аккаунт по размерам',
  'Won from you, chips': 'Выиграл у вас, фишки',
  // the seeded default markers' names while not renamed (lib/config/marker-name.ts)
  'marker|Fish': 'Фиш',
  'marker|Reg': 'Рег',
  'Chips this name won from you in these tournament hands. Plus: he took chips from you; minus: you took them from him.':
    'Фишки, которые этот ник выиграл у вас в этих турнирных раздачах. Плюс: он забрал фишки у вас; минус: вы у него.',
  'Chips he won from your accounts in every tournament hand you shared, in this database. Minus: you won them from him. 95% interval in brackets.':
    'Сколько фишек он выиграл у ваших аккаунтов во всех общих турнирных раздачах этой базы. Минус — выиграли вы. В скобках 95% интервал.',
  'No hands here: the clean view would change nothing.': 'Здесь нет раздач: чистый вид ничего бы не изменил.',
};

export default entries;
