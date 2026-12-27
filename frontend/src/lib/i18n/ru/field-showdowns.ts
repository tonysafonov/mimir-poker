import type { Dictionary } from '..';

/** The Field tab: What they show down, the strength bar, and Worth a look (docs/specs/FIELD.md §9, §11). */
const entries: Dictionary = {
  // strength groups and the bar
  'Nothing': 'Ничего',
  'A draw': 'Дро',
  'Pair below top': 'Пара ниже топ-пары',
  'Top pair or overpair': 'Топ-пара или оверпара',
  'Two pair or better': 'Две пары или лучше',
  'None shown': 'Ничего не показано',
  'Too few shown hands to draw ({n}).': 'Слишком мало показанных рук для полосы ({n}).',
  '{n} shown hands; 95% interval in brackets': 'Показанных рук: {n}; в скобках 95% интервал',
  'shown {share} of 1 call': 'показано {share} · коллов: 1',
  'shown {share} of {n} calls': 'показано {share} · коллов: {n}',
  'Shown {share} of {n} calls (95% interval in brackets).': 'Показано {share} · коллов: {n} (в скобках 95% интервал).',
  'shown {share} of 1 bet': 'показано {share} · бетов: 1',
  'shown {share} of {n} bets': 'показано {share} · бетов: {n}',
  'Shown {share} of {n} bets (95% interval in brackets).': 'Показано {share} · бетов: {n} (в скобках 95% интервал).',
  'A call needs ≥ {band} bluffs': 'Коллу нужно ≥ {band} блефов',
  'Only called bets show their cards: bets that won at once never do, and a turn bet or call shows only when the player reached showdown. This is what was shown, not what they bet or called with.':
    'Карты видны только у бетов, которые заколлировали: беты, забравшие банк сразу, их не показывают, а бет или колл на тёрне виден, только если игрок дошёл до шоудауна. Это то, что показали, а не то, с чем ставили или коллировали.',
  'Rooms other than GG Network may hide a losing hand.': 'В румах кроме GG Network проигравшую руку могут не показать.',

  // sizes, lines, pots
  'Overbet': 'Овербет',
  'All-in / short': 'Олл-ин / короткий',
  '{size} pot': '{size} банка',
  'All sizes': 'Все размеры',
  'All bets': 'Все беты',
  'Barrels': 'Баррели',
  'After a check': 'После чека',
  'Leads': 'Донки',
  'showdown line|Raises': 'Рейзы',
  'All pots': 'Все банки',
  'Single-raised': 'Рейз-банк',
  '3-bet': '3-бет',
  'Line': 'Линия',

  // the showdown block
  'What they show down': 'Что показывают на шоудауне',
  'What bettors showed': 'Что показали бетторы',
  'What callers showed': 'Что показали коллеры',
  'Whose cards': 'Чьи карты',
  'Against whom': 'Против кого',
  'Against everyone': 'Против всех',
  'When you called': 'Когда вы коллировали',
  'When {name} called': 'Когда {name} коллировал',
  'What they called you with': 'С чем коллировали вас',
  'What they called {name} with': 'С чем коллировали {name}',
  'All opponents': 'Все оппоненты',
  'Bettors: {cohort}': 'Бетторы: {cohort}',
  'Callers: {cohort}': 'Коллеры: {cohort}',
  'Shown hands by bet size': 'Показанные руки по размеру бета',
  'No bets of this kind in these hands.': 'В этих раздачах нет таких бетов.',
  'No calls of this kind in these hands.': 'В этих раздачах нет таких коллов.',
  'not shown in this block.': 'в этом блоке не показывается.',
  "Counted per bet from the bettor's showdown, so in multiway pots the opened hands can differ from the count by a few.":
    'Считается по бетам, по шоудауну бетторов, поэтому в мультивее открытые раздачи могут на несколько отличаться от числа.',
  "Counted per call from the caller's showdown: a bet two players called counts twice, so in multiway pots the opened hands can differ from the count by a few.":
    'Считается по коллам, по шоудауну коллеров: бет, который заколлировали двое, считается дважды, поэтому в мультивее открытые раздачи могут на несколько отличаться от числа.',
  'Hands where an opponent bet the river, you called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где оппонент поставил на ривере, вы заколлировали и дошли до шоудауна: любой размер, любой оппонент.',
  'Hands where an opponent bet the turn, you called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где оппонент поставил на тёрне, вы заколлировали и дошли до шоудауна: любой размер, любой оппонент.',
  'Hands where an opponent bet the river, {name} called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где оппонент поставил на ривере, {name} заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',
  'Hands where an opponent bet the turn, {name} called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где оппонент поставил на тёрне, {name} заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',
  'Hands where you bet the river, an opponent called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где вы поставили на ривере, оппонент заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',
  'Hands where you bet the turn, an opponent called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где вы поставили на тёрне, оппонент заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',
  'Hands where {name} bet the river, an opponent called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где {name} поставил на ривере, оппонент заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',
  'Hands where {name} bet the turn, an opponent called and the hand reached showdown: every size, every opponent.':
    'Раздачи, где {name} поставил на тёрне, оппонент заколлировал и дошёл до шоудауна: любой размер, любой оппонент.',

  // worth a look
  'Worth a look': 'Стоит посмотреть',
  "Worth a look: {name}'s hands": 'Стоит посмотреть: раздачи {name}',
  'River bets with nothing, answered by a fish': 'Беты на ривере с ничем, отвечал фиш',
  'River checked behind with top pair or better': 'Чек позади на ривере с топ-парой или лучше',
  'River calls by bet size': 'Коллы на ривере по размеру бета',
  'Folds to a delayed c-bet': 'Фолды на отложенный конт-бет',
  'Your river bets with nothing (a missed hand or ace high) where at least one opponent still to act was a fish, and how often the bet won the pot at once.':
    'Ваши беты на ривере с ничем (непришедшая рука или туз старшая), где хотя бы один оппонент, которому оставалось ответить, был фишем, и как часто бет сразу забирал банк.',
  "{name}'s river bets with nothing (a missed hand or ace high) where at least one opponent still to act was a fish, and how often the bet won the pot at once.":
    'Беты {name} на ривере с ничем (непришедшая рука или туз старшая), где хотя бы один оппонент, которому оставалось ответить, был фишем, и как часто бет сразу забирал банк.',
  'River hands where an opponent checked and you checked behind last to act with top pair or better, and how often you won at showdown.':
    'Раздачи, где оппонент чекнул ривер, а вы последним прочекали следом с топ-парой или лучше, и как часто вы выиграли на шоудауне.',
  'River hands where an opponent checked and {name} checked behind last to act with top pair or better, and how often {name} won at showdown.':
    'Раздачи, где оппонент чекнул ривер, а {name} последним прочекал следом с топ-парой или лучше, и как часто {name} выиграл на шоудауне.',
  "Your calls of a river bet by the bet's size, how often you won at showdown, and the share a call of that size needs.":
    'Ваши коллы бета на ривере по размеру бета, как часто вы выиграли на шоудауне и какая доля нужна коллу такого размера.',
  "{name}'s calls of a river bet by the bet's size, how often {name} won at showdown, and the share a call of that size needs.":
    'Коллы {name} бета на ривере по размеру бета, как часто {name} выиграл на шоудауне и какая доля нужна коллу такого размера.',
  'Turns where the flop went without a bet and the preflop raiser bet into you, and how often you folded.':
    'Тёрны, где флоп прошёл без бета, а префлоп-рейзер поставил в вас, и как часто вы сбросили.',
  'Turns where the flop went without a bet and the preflop raiser bet into {name}, and how often {name} folded.':
    'Тёрны, где флоп прошёл без бета, а префлоп-рейзер поставил в {name}, и как часто {name} сбросил.',
  'Everyone folded': 'Все сбросили',
  'Won at showdown': 'Выиграл на шоудауне',
  'Won the pot at once': 'Сразу забрал банк',
  'Needs': 'Нужно',
  'Needs {band} folds': 'Нужно {band} фолдов',
  'Needs to win {band}': 'Нужно выиграть {band}',
  'Nothing includes a nut flush blocker, a missed draw, ace high or high card on the river. Hands that play the board are excluded. A fish must meet the minimum sample in your reg rule. The bet wins at once when everyone left to act folds and nobody is already all-in behind it. Open these hands shows all such river bets, including those against other players. The required fold share is risk ÷ (pot + risk).':
    'В группу «Ничего» входят блокер натсового флеша, незакрывшееся дро, туз старшая и старшая карта на ривере. Руки, в которых играет борд, исключены. Фиш должен набрать минимум раздач по вашему правилу регов. Бет сразу забирает банк, если все оставшиеся оппоненты сбросили и за ставкой никто не был в олл-ине. «Открыть раздачи» показывает все такие беты на ривере, в том числе против других игроков. Нужная доля фолдов равна риску, делённому на сумму банка и риска.',
  'Includes top pair with any kicker, overpairs and all hands from two pair up on the river. Reading each hand can make this card slower to load.':
    'Учитываются топ-пары с любым кикером, оверпары и все руки от двух пар и выше на ривере. Из-за разбора каждой раздачи эта карточка может загружаться дольше.',
  'Sizes use the pot before the bet. A call after another call counts at the original price. A call after a raise is excluded. For a bet of r times the pot, the break-even win rate is r ÷ (1 + 2 × r).':
    'Размер бета считаем от банка до ставки. Если другой игрок уже сделал колл, размер бета остаётся прежним. Колл после рейза не учитываем. Если ставка равна r долям банка, для безубыточного колла нужно выигрывать с частотой r ÷ (1 + 2 × r).',
  'Chances to face the bet, in position and out of position. A row opens every hand where you faced the bet, whatever you answered.':
    'Возможности встретить такой бет, в позиции и без позиции. Строка открывает все раздачи, где вы встретили этот бет, что бы вы ни ответили.',
  "Chances to face the bet, in position and out of position. A row opens every hand where {name} faced the bet, whatever {name} answered.":
    'Возможности встретить такой бет, в позиции и без позиции. Строка открывает все раздачи, где {name} встретил этот бет, что бы {name} ни ответил.',
  '>100% pot': '>100% банка',
  '<60% pot': '<60% банка',
  '60–<75% pot': '60–<75% банка',
  '75–100% pot': '75–100% банка',
  '{bb} bb per hand': '{bb} bb за раздачу',
  "Needs your reg rule's types: cash only.": 'Нужны типы из правила регов: только кэш.',
  'None in these hands.': 'В этих раздачах таких нет.',
  'Too few hands to look at yet ({n}).': 'Пока слишком мало раздач, чтобы смотреть ({n}).',
  'When you bet the river, they called: {list}': 'Когда вы ставили на ривере, вас коллировали: {list}',
  'When {name} bet the river, they called: {list}': 'Когда {name} ставил на ривере, его коллировали: {list}',
  'A delayed c-bet needs, in folds: {list}': 'Отложенному конт-бету нужно фолдов: {list}',
  'Bet numbers are being filled in: {n} of your hands are not counted yet.': 'Цифры по бетам ещё заполняются: ваших раздач пока не посчитано: {n}.',
  "Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.": 'Цифры по бетам ещё заполняются: раздач {name} пока не посчитано: {n}.',
  'How this card is counted': 'Как считается эта карточка',
  'Rows of {card}': 'Строки: {card}',
  'Open these hands': 'Открыть эти раздачи',
  'Open these hands: {row}': 'Открыть эти раздачи: {row}',
  'More ways to open': 'Другие способы открыть',
  'Open in Hands': 'Открыть в Раздачах',
  'Open in Results': 'Открыть в Результатах',
  'No hands for this filter.': 'Под этот фильтр нет раздач.',
  'These numbers did not refresh: {reason}': 'Цифры не обновились: {reason}',

  // request failures
  'The showdown numbers failed': 'Не удалось посчитать шоудауны',
  'The worth-a-look cards failed': 'Не удалось посчитать карточки «Стоит посмотреть»',
  'The check-back card failed': 'Не удалось посчитать карточку «Чек позади на ривере»',
  'The response numbers failed': 'Не удалось посчитать ответы на беты',

  '#hand': ['раздача', 'раздачи', 'раздач'],

  // the strength bars' key (FIELD.md §9.4)
  'Colours of the bars': 'Цвета полос',
  // the fish card's open words (FIELD.md §11.1)
  'Open all such river bets': 'Открыть все такие беты на ривере',
  'Open all {n} such river bets': 'Открыть все такие беты на ривере ({n})',
  'Open all {n} such river bets of this size: not only those answered by a fish.':
    'Открыть все такие беты на ривере этого размера ({n}): не только те, на которые отвечал фиш.',
  'Open all such river bets of this size: not only those answered by a fish, so more hands than this row counts.':
    'Открыть все такие беты на ривере этого размера: не только те, на которые отвечал фиш, поэтому раздач больше, чем считает эта строка.',
  // Chip labels the backend puts on the Field's line steps (FIELD.md §2.6 "Pill labels"): the
  // cards' lines (field_audits.py) and the vs-you showdown totals (field_bets.py)
  'River bet': 'Бет на ривере',
  'Called a river bet': 'Колл бета на ривере',
  'River checked behind': 'Чек следом на ривере',
  'Faced a delayed c-bet on the turn, in position': 'Против отложенного конт-бета на тёрне, в позиции',
  'Faced a delayed c-bet on the turn': 'Против отложенного конт-бета на тёрне',
  'Called a turn bet': 'Колл бета на тёрне',
  'Turn bet, called': 'Бет на тёрне, заколлирован',
  'River bet, called': 'Бет на ривере, заколлирован',
  // open counts (FIELD.md §2.6, §11.2)
  'Open this hand': 'Открыть эту раздачу',
  'Open these {n} hands': 'Открыть эти раздачи ({n})',
  '1 bet answered by a fish · opens all {n} such river bets': 'Бетов, на которые отвечал фиш: 1 · открывает все такие беты на ривере: {n}',
  '{count} bets answered by a fish · opens all {n} such river bets': 'Бетов, на которые отвечал фиш: {count} · открывает все такие беты на ривере: {n}',
  '1 call · opens {n} hands': 'Коллов: 1 · открывает раздач: {n}',
  '{count} calls · opens {n} hands': 'Коллов: {count} · открывает раздач: {n}',
  '{count} counted · opens {n} hands': 'Посчитано: {count} · открывает раздач: {n}',
};

export default entries;
