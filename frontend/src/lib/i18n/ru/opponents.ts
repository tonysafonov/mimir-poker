import type { Dictionary } from '..';

/** The Field tab (FIELD.md): the frame, the cohort switch, the field table, the comparison, the tables; v1's names list and panel (still used by the Names part). */
const entries: Dictionary = {
  // the screen
  'No hands match the filter, so there are no opponents to read.': 'Под фильтр не попала ни одна раздача, поэтому читать некого.',
  'The field and the tables read whole hands: the situation steps of the filter are not applied to them. The names list applies them.':
    'Поле и столы читают раздачи целиком: шаги ситуации из фильтра к ним не применяются. Список ников их применяет.',
  'Who sits with you': 'Кто сидит с вами',
  'How the field plays': 'Как играет поле',
  'every opponent seat in these hands': 'каждое место оппонента в этих раздачах',
  'every opponent seat; regs and fish are read from cash hands only': 'каждое место оппонента; реги и фиши определяются только по кэш-раздачам',
  'Your own numbers did not load: {reason}': 'Ваши цифры не загрузились: {reason}',
  'How you do against them': 'Как вы играете против них',
  'EV bb/100 by who was at the table; a button sets the clean view': 'EV bb/100 по тому, кто сидел за столом; кнопка включает чистый вид',
  '{hands} had neither: an opponent without a type and no fish.': '{hands} — ни то ни другое: оппонент без типа и ни одного фиша.',
  'Who was at the table is read from cash hands: tournaments have no fish or regs to split by.':
    'Кто сидел за столом, определяется по кэш-раздачам: в турнирах нет фишей и регов, по которым можно разбить.',
  'Where you differ from the field': 'Где вы отличаетесь от поля',
  '{points}+ points apart, {chances}+ chances on each side': 'разница от {points} пунктов, от {chances} возможностей с каждой стороны',
  'Needs the field and your own numbers.': 'Нужны цифры поля и ваши.',
  'Names': 'Ники',
  '{names} {word} in these hands, {readable} with a sample worth reading': '{names} {word} в этих раздачах, с выборкой, которую стоит читать: {readable}',
  'Find any player…': 'Найти любого игрока…',
  'Hide names': 'Скрыть ники',
  'Show names': 'Показать ники',
  'Names are listed for up to {max} hands at a time, and this filter holds {hands}. Pick the last session or a shorter date range, or find a player by name.':
    'Ники показываются максимум для {max} раздач за раз, а в этом фильтре {hands}. Выберите последнюю сессию или период короче либо найдите игрока по нику.',
  "Couldn't load the names.": 'Не удалось загрузить ники.',
  'No name matches.': 'Ни один ник не подходит.',

  // the field
  'Showdown': 'Шоудаун',
  'No type': 'Без типа',
  '{share} of seats · {names}': '{share} мест · {names}',
  '{share} of seats': '{share} мест',
  '1 name': '1 ник',
  '{n} names': 'ников: {n}',
  'Every opponent seat in these hands, each counted once per hand: a player with more hands weighs more.':
    'Каждое место оппонента в этих раздачах, по разу на раздачу: у игрока с большим числом раздач больше вес.',
  'Seats of players the rule in Settings › Game Types calls regs.': 'Места игроков, которых правило из Настройки › Типы игры считает регами.',
  'Seats of players the rule calls fish. On rooms with short-lived names most names are fish for lack of hands.':
    'Места игроков, которых правило считает фишами. В румах с недолгими никами большинство ников — фиши из-за нехватки раздач.',
  'The same stat over your own hands of the filter, as the Stats tab counts it.': 'Тот же стат по вашим раздачам фильтра, как его считает вкладка Статистика.',
  '{seats} opponent seats · {names}': 'мест оппонентов: {seats} · {names}',
  '{n} opponents per hand': '{n} оппонента на раздачу',
  'No chances in these hands.': 'В этих раздачах нет возможностей.',
  '{n} chances': 'возможностей: {n}',
  'Stat': 'Стат',
  'No clear difference: every stat with enough chances sits close to the field.': 'Явной разницы нет: каждый стат с достаточным числом возможностей близок к полю.',
  '{name} minus the field, in points': '{name} минус поле, в пунктах',
  "The field's numbers failed": 'Цифры поля не загрузились',

  // the tables
  'Who was at the table': 'Кто сидел за столом',
  'Hands of the filter by who else was dealt in. Fish and regs follow the rule in Settings › Game Types.':
    'Раздачи фильтра по тому, кто ещё в них сидел. Фиши и реги — по правилу из Настройки › Типы игры.',
  'Tables with a fish': 'Столы с фишем',
  'at least one opponent is a fish': 'хотя бы один оппонент — фиш',
  'Only regs': 'Только реги',
  'every opponent is a reg': 'все оппоненты — реги',
  'two players dealt in': 'в раздаче двое',
  'Only these': 'Только эти',
  'Show all': 'Показать все',
  'The clean view keeps only these hands.': 'Чистый вид оставляет только эти раздачи.',
  'Leave out': 'Убрать',
  'Bring back': 'Вернуть',
  'The clean view leaves these hands out.': 'Чистый вид убирает эти раздачи.',

  // the names list and its panel
  "Reg or Fish by the rule in Settings › Game Types, over the name's cash hands in this workspace.":
    'Рег или фиш по правилу из Настройки › Типы игры, по кэш-раздачам ника в этой базе.',
  "Names on {rooms} change every session or two: a name's numbers describe that name, not a person. The field above reads seats, so it holds.":
    'Ники на {rooms} меняются каждую сессию-другую: цифры ника описывают ник, а не человека. Поле выше читает места, поэтому ему это не мешает.',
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
  'In these hands': 'В этих раздачах',
  'What this name won from you in all your hands together. Minus: you won from him.': 'Сколько этот ник выиграл у вас во всех общих раздачах. Минус — выиграли вы.',

  // the Field frame (FIELD.md §2)
  'This block loads when you scroll to it.': 'Этот блок загрузится, когда вы до него докрутите.',
  'Situation steps are not applied to the field: it reads whole hands. The Names part applies them.':
    'Шаги ситуации к полю не применяются: оно читает раздачи целиком. Часть «Ники» их применяет.',
  'Your side of the comparison did not load: {reason}': 'Ваша сторона сравнения не загрузилась: {reason}',
  'The second field did not load: {reason}': 'Второе поле не загрузилось: {reason}',
  "{name}'s own numbers did not load: {reason}": 'Цифры {name} не загрузились: {reason}',
  'Your side: {name}': 'Ваша сторона: {name}',
  'How {name} does against them': 'Как {name} играет против них',
  'Where you differ from the field — worth a look': 'Где вы отличаетесь от поля — стоит посмотреть',
  'Where {name} differs from the field — worth a look': 'Где {name} отличается от поля — стоит посмотреть',
  '{hands} had neither: a No type opponent at the table, and no Fish.': '{hands} — ни то ни другое: за столом оппонент «Без типа» и ни одного фиша.',

  // cohorts (FIELD.md §3)
  'All opponents': 'Все оппоненты',
  'Which opponents': 'Какие оппоненты',
  '#seat': ['место', 'места', 'мест'],
  'Every opponent seat in these hands.': 'Каждое место оппонента в этих раздачах.',
  'No seats of this type in these hands.': 'В этих раздачах нет мест такого типа.',
  'How these are counted': 'Как это считается',
  "Opponents' seats in your hands of this filter, all added up: a player with more hands counts more. Intervals are 95%, over seats, bets or answers; with few players they are narrower than the spread between players. No number here is a norm.":
    'Места оппонентов в ваших раздачах этого фильтра, всё сложено: у игрока с большим числом раздач больше вес. Интервалы 95%, по местам, ставкам или ответам; когда игроков мало, они уже разброса между игроками. Ни одна цифра здесь не норма.',
  "Opponents' seats in {name}'s hands of this filter, all added up: a player with more hands counts more. Intervals are 95%, over seats, bets or answers; with few players they are narrower than the spread between players. No number here is a norm.":
    'Места оппонентов в раздачах {name} этого фильтра, всё сложено: у игрока с большим числом раздач больше вес. Интервалы 95%, по местам, ставкам или ответам; когда игроков мало, они уже разброса между игроками. Ни одна цифра здесь не норма.',
  'Fish: players you set as Fish, players your Fish rule matches, and players your reg rule calls fish with at least {n} hands. Other names with fewer hands are under No type.':
    'Фиши: игроки, которых вы отметили как фишей, игроки под вашим правилом для фишей и игроки, которых правило регов считает фишами, от {n} раздач. Остальные ники с меньшим числом раздач — в «Без типа».',
  'Regs: players you set as Reg, players your Reg rule matches, and players your reg rule calls regs (Settings › Regular).':
    'Реги: игроки, которых вы отметили как регов, игроки под вашим правилом для регов и игроки, которых правило регов считает регами (Настройки › Рег).',
  'No type: names with fewer than {n} hands that no class set by hand or rule of yours covers, and players without a cash hand.':
    'Без типа: ники меньше чем с {n} раздачами, которым класс не задан ни вручную, ни вашим правилом, и игроки без кэш-раздач.',
  "{room} changes names every session or two. The field adds up by seats and stays readable; a name's numbers describe that name only. Your reg rule types a name from {n} hands, so most {room} names are under No type. A Fish or Reg rule of your own (Settings › Regular) can type them from fewer hands.":
    '{room} меняет ники каждую сессию-другую. Поле складывается по местам и остаётся читаемым; цифры ника описывают только этот ник. Правило регов определяет тип ника от {n} раздач, поэтому большинство ников {room} — в «Без типа». Ваше правило для фишей или регов (Настройки › Рег) может определить их и по меньшему числу раздач.',
  "{rooms} change names every session or two. The field adds up by seats and stays readable; a name's numbers describe that name only. Your reg rule types a name from {n} hands, so most of their names are under No type. A Fish or Reg rule of your own (Settings › Regular) can type them from fewer hands.":
    '{rooms} меняют ники каждую сессию-другую. Поле складывается по местам и остаётся читаемым; цифры ника описывают только этот ник. Правило регов определяет тип ника от {n} раздач, поэтому большинство их ников — в «Без типа». Ваше правило для фишей или регов (Настройки › Рег) может определить их и по меньшему числу раздач.',
  'Tournaments: the field is not split by type (your reg rule reads cash hands).':
    'Турниры: поле не делится по типам (ваше правило регов читает кэш-раздачи).',

  // mixed scope (FIELD.md §4.5)
  '#stake': ['лимит', 'лимита', 'лимитов'],
  '#table size': ['размер стола', 'размера стола', 'размеров стола'],
  '#room': ['рум', 'рума', 'румов'],
  'These hands mix {parts}; field numbers add them up.': 'В этих раздачах смешаны {parts}; цифры поля их складывают.',
  'Narrow the filter to {value}': 'Сузить фильтр до {value}',
  '{n}-max': '{n}-max',

  // the field table (FIELD.md §4.2, §4.4)
  'Against you': 'Против вас',
  'Against {name}': 'Против {name}',
  'Against others': 'Против других',
  'all their decisions, those against you included': 'все их решения, против вас тоже',
  'all their decisions, those against {name} included': 'все их решения, против {name} тоже',
  'Every decision of every opponent seat in these hands, the answers to you included: a player with more hands weighs more. Hover a number for its interval.':
    'Каждое решение каждого места оппонента в этих раздачах, ответы вам тоже: у игрока с большим числом раздач больше вес. Интервал — в подсказке у цифры.',
  'Every decision of every opponent seat in these hands, the answers to {name} included: a player with more hands weighs more. Hover a number for its interval.':
    'Каждое решение каждого места оппонента в этих раздачах, ответы {name} тоже: у игрока с большим числом раздач больше вес. Интервал — в подсказке у цифры.',
  'from {players}': 'всего {players}',
  'Five players hold most of these seats: the interval is narrower than the spread between players.':
    'Большинство этих мест у пяти игроков: интервал уже разброса между игроками.',
  "Their decisions where you were not the one they answered: the column's numbers minus those against you (action stats only).":
    'Их решения, где они отвечали не вам: цифры столбца минус цифры против вас (только статы действий).',
  "Their decisions where {name} was not the one they answered: the column's numbers minus those against {name} (action stats only).":
    'Их решения, где они отвечали не {name}: цифры столбца минус цифры против {name} (только статы действий).',
  'Their decisions where you were the one they answered, counted as the Stats tab counts its vs-you values (General rows only).':
    'Их решения, где они отвечали вам, посчитанные так же, как вкладка Статистика считает значения против вас (только строки General).',
  'Their decisions where {name} was the one they answered, counted as the Stats tab counts its vs-you values (General rows only).':
    'Их решения, где они отвечали {name}, посчитанные так же, как вкладка Статистика считает значения против вас (только строки General).',
  'Second field': 'Второе поле',
  'The same numbers over the second field you picked in Compare with…': 'Те же цифры по второму полю, выбранному в «Сравнить с…»',
  'Reference': 'Эталон',
  "The same stat over {name}'s own hands of the filter, as the Stats tab counts it.": 'Тот же стат по раздачам {name} в фильтре, как его считает вкладка Статистика.',
  'Against {name}: counted against your accounts only.': 'Против {name}: считается только против ваших аккаунтов.',
  'this player': 'этого игрока',
  '95% interval: {band}': 'Интервал 95%: {band}',
  'Counted for action stats only.': 'Считается только для статов действий.',
  'Worth a look: {a} is above {b}, the intervals apart.': 'Стоит посмотреть: {a} выше {b}, интервалы не пересекаются.',
  'Worth a look: {a} is below {b}, the intervals apart.': 'Стоит посмотреть: {a} ниже {b}, интервалы не пересекаются.',
  'No clear difference.': 'Явной разницы нет.',
  '{gap} points': '{gap} п.',
  '{name} minus {field}, in points': '{name} минус {field}, в пунктах',

  // compare two fields (FIELD.md §12)
  'Compare with…': 'Сравнить с…',
  'Compared with {name}': 'Сравнение с {name}',
  'Compare two fields': 'Сравнить два поля',
  'A second field next to this one, on the Field only. Your filter stays as it is.': 'Второе поле рядом с этим, только на вкладке Поле. Ваш фильтр не меняется.',
  'Your side': 'Ваша сторона',
  'with': 'с',
  'Off': 'Выключено',
  'From the bar': 'Из панели',
  'From the bar: {name}': 'Из панели: {name}',
  'Room {id}': 'Рум {id}',
  'Only one stake in these hands.': 'В этих раздачах только один лимит.',
  'Only one room in these hands.': 'В этих раздачах только один рум.',
  'Only one table size in these hands.': 'В этих раздачах только один размер стола.',
  'Pick a date range first.': 'Сначала выберите период.',
  'This date range has no window of the same length before it.': 'Перед этим периодом нет окна той же длины.',
  'This comparison has no hands.': 'В этом сравнении нет раздач.',
  'No hands for {name}.': 'Нет раздач для {name}.',
  '{source}: not read on the Field. Use Compare with… for a second field.': '{source}: на вкладке Поле не читается. Второе поле — через «Сравнить с…».',
  'Comparing {a} with {b} on the Field only; your filter is unchanged.': 'Сравнение {a} с {b} только на вкладке Поле; ваш фильтр не меняется.',
  'Comparing these hands with {b} on the Field only; your filter is unchanged.': 'Сравнение этих раздач с {b} только на вкладке Поле; ваш фильтр не меняется.',
  'Comparing the hands after the checkpoint with {b} on the Field only; your filter is unchanged.': 'Сравнение раздач после чекпойнта с {b} только на вкладке Поле; ваш фильтр не меняется.',
  'Your date range ends before this checkpoint.': 'Ваш период заканчивается до этого чекпойнта.',
  'This period overlaps your date range. Pick dates outside it, or another comparison.': 'Этот период пересекается с датами фильтра. Выберите даты вне их или другое сравнение.',

  // how you do against them (FIELD.md §10)
  'Tables with a Fish': 'Столы с фишем',
  'at least one opponent is Fish': 'хотя бы один оппонент — фиш',
  'At least one opponent is Fish, as on the Field: set as Fish by you, matched by your Fish rule, or called a fish by your reg rule with at least {n} hands. Names with fewer hands are No type.':
    'Хотя бы один оппонент — фиш, как на вкладке Поле: вы отметили его фишем, его нашло ваше правило для фишей или правило регов считает его фишем, от {n} раздач. Ники с меньшим числом раздач — «Без типа».',
  'At least one opponent is Fish, as on the Field: set as Fish by you, matched by your Fish rule, or called a fish by your reg rule. Names with too few hands for it are No type.':
    'Хотя бы один оппонент — фиш, как на вкладке Поле: вы отметили его фишем, его нашло ваше правило для фишей или правило регов считает его фишем. Ники, которым не хватает раздач для этого правила, — «Без типа».',
  'Every opponent is Reg, as on the Field: set as Reg by you, matched by your Reg rule, or called a reg by your reg rule (Settings › Regular). A No type opponent leaves the hand out.':
    'Каждый оппонент — рег, как на вкладке Поле: вы отметили его регом, его нашло ваше правило для регов или правило регов считает его регом (Настройки › Рег). Оппонент «Без типа» исключает раздачу.',
  'Two players dealt in: the heads-up blinds.': 'В раздаче двое: блайнды хедз-апа.',
  "Hands of the filter by who else was dealt in. Fish and Reg are the Field's classes: your marks, your Fish and Reg rules, then the reg rule (Settings › Regular).":
    'Раздачи фильтра по тому, кто ещё в них сидел. Фиш и рег — классы вкладки Поле: ваши отметки, ваши правила для фишей и регов, затем правило регов (Настройки › Рег).',

  // errors
  'This version of the server does not answer that yet: restart Mimir Poker.': 'Эта версия сервера пока на это не отвечает: перезапустите Mimir Poker.',
  'The server did not answer. Is Mimir Poker still running?': 'Сервер не ответил. Mimir Poker ещё запущен?',
  'The server could not read this filter.': 'Сервер не смог прочитать этот фильтр.',
  'The server failed while counting. Try again; if it keeps failing, the log says why.': 'Сервер сбился при подсчёте. Попробуйте ещё раз; если повторится, причина есть в логе.',
};

export default entries;
