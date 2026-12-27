import type { Dictionary } from '..';

/** The Field tab's bet blocks: Response to your bets and How they fight back (docs/specs/FIELD.md §7, §8). */
const entries: Dictionary = {
  // clients
  'The response to bets failed to load': 'Не удалось загрузить ответы на беты',
  'How the field fights back failed to load': 'Не удалось загрузить, как поле отвечает агрессией',

  // Response to your bets: heading, toggle, lines
  'Response to your bets': 'Ответ на ваши беты',
  "Response to {name}'s bets": 'Ответ на беты {name}',
  'per bet: did everyone fold, did someone call, did someone raise': 'по каждому бету: все сбросили, кто-то заколлировал, кто-то сделал рейз',
  'Which share the cells show': 'Какую долю показывают ячейки',
  'Everyone folded': 'Все сбросили',
  'Called': 'Колл',
  'Raised': 'Рейз',
  'Needs': 'Нужно',
  'Middle 80% of the fold shares the bets in this cell need (yours and theirs): risk ÷ (pot + risk).':
    'Средние 80% долей фолдов, которые нужны бетам этой ячейки (вашим и их): риск ÷ (банк + риск).',
  'Against everyone': 'Против всех',
  'Against you': 'Против вас',
  'Against {name}': 'Против {name}',
  "Other players' bets after you folded: no filter opens them.": 'Беты других игроков после вашего фолда: их не открывает ни один фильтр.',
  "Other players' bets after {name} folded: no filter opens them.": 'Беты других игроков после фолда {name}: их не открывает ни один фильтр.',
  'No size filter selects only raises leaving 1.5bb or less.':
    'Нет фильтра по размеру, который выбирает только рейзы с остатком 1.5bb или меньше.',
  'Raises leaving 1.5bb or less go here. Postflop bets always count by size, even when all-in.':
    'Сюда попадают рейзы с остатком 1.5bb или меньше. Беты на постфлопе всегда учитываются по размеру, даже олл-ин.',
  'Needs is the break-even fold rate, risk ÷ (pot + risk). Preflop re-raises are multiples of the previous raise. All-in / short includes raises leaving 1.5bb or less.':
    '«Нужно» показывает долю фолдов для безубыточной ставки, риск ÷ (банк + риск). Ререйзы на префлопе указаны в долях предыдущего рейза. В «Олл-ин / короткий» попадают рейзы с остатком 1.5bb или меньше.',
  'No bets in these hands.': 'В этих раздачах нет бетов.',
  'Bet numbers are being filled in: {n} of your hands are not counted yet.': 'Цифры по бетам ещё заполняются: ваших раздач пока не посчитано: {n}.',
  "Bet numbers are being filled in: {n} of {name}'s hands are not counted yet.": 'Цифры по бетам ещё заполняются: раздач {name} пока не посчитано: {n}.',
  'Line': 'Линия',
  'All sizes': 'Все размеры',

  // cohort
  'answering players|fish': 'фиши',
  'answering players|regs': 'реги',
  'answering players|players without a type': 'игроки без типа',
  'Answered by {cohort}': 'Отвечали {cohort}',
  'Bets where every opponent still to act was {who}.': 'Беты, где каждый оппонент, которому оставалось ответить, был {who}.',
  'one opponent was|a fish': 'фишем',
  'one opponent was|a reg': 'регом',
  'one opponent was|a player without a type': 'игроком без типа',
  'Only the answers of {cohort}.': 'Только ответы, где отвечали {cohort}.',
  'Too few bets answered only by {cohort} to read by size ({n}).': 'Слишком мало бетов, на которые отвечали только {cohort}, чтобы читать по размерам ({n}).',

  // rows (§7.2)
  'Open (EP / MP)': 'Открытие (EP / MP)',
  'Steal from CO': 'Стил с CO',
  'Steal from BTN': 'Стил с BTN',
  'Steal from SB': 'Стил с SB',
  'Isolation raise': 'Изолейт',
  '3-bet in position': '3-бет в позиции',
  '3-bet out of position': '3-бет без позиции',
  'Squeeze': 'Сквиз',
  '4-bet': '4-бет',
  'Flop c-bet · single-raised · in position': 'Конт-бет флопа · рейз-банк · в позиции',
  'Flop c-bet · single-raised · out of position': 'Конт-бет флопа · рейз-банк · без позиции',
  'Flop c-bet · 3-bet pot · in position': 'Конт-бет флопа · 3-бет банк · в позиции',
  'Flop c-bet · 3-bet pot · out of position': 'Конт-бет флопа · 3-бет банк · без позиции',
  'Flop c-bet · multiway': 'Конт-бет флопа · мультивей',
  'Flop bet after the raiser checked': 'Бет флопа после чека рейзера',
  'Turn barrel': 'Баррель на тёрне',
  'Turn delayed c-bet': 'Отложенный конт-бет на тёрне',
  'Turn probe': 'Проб на тёрне',
  'River barrel': 'Баррель на ривере',
  'River bet after a checked turn': 'Бет ривера после чека на тёрне',
  'River lead': 'Донк на ривере',
  'Preflop': 'Префлоп',
  'Flop': 'Флоп',
  'Turn': 'Тёрн',
  'River': 'Ривер',

  // columns (§7.3)
  'First raises, raise-to in bb': 'Первые рейзы, рейз до, bb',
  'Re-raises, × the raise they re-raise': 'Ререйзы: во сколько раз больше рейза перед ними',
  'Bet size, share of the pot': 'Размер бета, доля банка',
  'Overbet': 'Овербет',
  'All-in / short': 'Олл-ин / короткий',

  // grid lines and badges
  '1 spot without bets in these hands is hidden.': 'Скрыт 1 спот без бетов в этих раздачах.',
  '{n} spots without bets in these hands are hidden.': 'Скрыто спотов без бетов в этих раздачах: {n}.',
  'Folded {value} {band}; this size needs {needed}. Worth a look.': 'Сбросили {value} {band}; этому размеру нужно {needed}. Стоит посмотреть.',
  'Fold share within {points} points across {n} sizes — worth a look': 'Доля фолдов в пределах {points} пунктов на {n} размерах — стоит посмотреть',
  'Your sizes': 'Ваши размеры',
  "{name}'s sizes": 'Размеры {name}',
  'Of your {n} bets of this spot, by size.': 'Из ваших бетов в этом споте ({n}), по размерам.',
  "Of {name}'s {n} bets of this spot, by size.": 'Из бетов {name} в этом споте ({n}), по размерам.',
  'This field': 'Это поле',
  'Apart. Worth a look.': 'Расходятся. Стоит посмотреть.',

  // click-through (§2.6)
  'Open your {n} {bets}': 'Открыть ваши беты ({n})',
  "Open {name}'s {n} {bets}": 'Открыть беты {name} ({n})',
  'Open all {n} of your {bets} of this size': 'Открыть все ваши беты этого размера ({n})',
  "Open all {n} of {name}'s {bets} of this size": 'Открыть все беты {name} этого размера ({n})',
  'Not only those answered by {cohort}.': 'Не только те, на которые отвечали {cohort}.',
  'Open hands': 'Открыть раздачи',
  'Open in Results': 'Открыть в Результатах',

  // How they fight back (§8)
  'How they fight back': 'Как они отвечают агрессией',
  'Each cell: {everyone} · {you}': 'В каждой ячейке: {everyone} · {you}',
  'No answers in these hands.': 'В этих раздачах нет ответов.',
  'B: {name}, against everyone.': 'B: {name}, против всех.',
  'Raises by your bet size': 'Рейзы по размеру ваших бетов',
  "Raises by {name}'s bet size": 'Рейзы по размеру бетов {name}',
  'Of the answers to bets of this spot and size, the share that raised: per answer. Against everyone counts only bets made after you folded.':
    'Из ответов на беты этого спота и размера — доля рейзов, по каждому ответу. «Против всех» считает только беты после вашего фолда.',
  'Of the answers to bets of this spot and size, the share that raised: per answer. Against everyone counts only bets made after {name} folded.':
    'Из ответов на беты этого спота и размера — доля рейзов, по каждому ответу. «Против всех» считает только беты после фолда {name}.',
  'Flop c-bet, check-raised': 'Конт-бет флопа, чек-рейз',
  'Flop c-bet, raised without a check': 'Конт-бет флопа, рейз без чека',
  'Bet': 'Бет',
  'Answers to a first raise, by position': 'Ответы на первый рейз, по позициям',
  'Answers to an open, a steal or an isolation raise, by the answering seat. 3-bet: re-raised with nobody calling in front; squeeze: re-raised after a call. Players who had limped are left out: they answer a raise of their own limp.':
    'Ответы на открытие, стил или изолейт по позиции отвечающего. 3-бет — ререйз, когда до него никто не заколлировал; сквиз — ререйз после колла. Лимперы не считаются: они отвечают на рейз своего лимпа.',
  'Position': 'Позиция',
  'Call': 'Колл',
  'Fold': 'Фолд',
  'By opener': 'По открывшему',
  'vs {opener}': 'против {opener}',
  'Blinds against a steal, by size': 'Блайнды против стила, по размеру',
  "The small and big blind answering a steal from CO, BTN or SB (not heads-up), by the steal's raise-to in bb.":
    'Малый и большой блайнд отвечают на стил с CO, BTN или SB (не хедз-ап), по размеру стила в bb.',
  'Which answer the cells show': 'Какой ответ показывают ячейки',
  'Blind against stealer': 'Блайнд против стилера',
  '{defender} vs {stealer}': '{defender} против {stealer}',
  'Answer to a re-raise, by position': 'Ответ на ререйз, по позициям',
  'The player whose raise was re-raised: folded, called or raised again. A 3-bet answers an open; a 4-bet answers a 3-bet.':
    'Игрок, чей рейз ререйзнули: сфолдил, заколлировал или снова сделал рейз. 3-бет — ответ на открытие; 4-бет — ответ на 3-бет.',
  'Facing a 3-bet': 'Против 3-бета',
  'Facing a 4-bet': 'Против 4-бета',

  // shared
  'Try again': 'Повторить',
  'Updating…': 'Обновление…',
  // Chip labels the backend puts on the steps of a cell (field_bets.py): the river barrel's line and
  // the Bet Sizing buckets (popup_records.py), also drawn by the stat popup's Bet Sizing tab
  'River bet after a turn bet or raise': 'Бет на ривере после бета или рейза на тёрне',
  // Earlier labels can still appear in saved filters and recorded demo responses.
  'Overbet (≥ 1.001 pot)': 'Овербет (≥ 1.001 банка)',
  '0.251-0.399 pot': '0.251-0.399 банка',
  '0.4-0.599 pot': '0.4-0.599 банка',
  '0.6-0.799 pot': '0.6-0.799 банка',
  'Raise 1-2x': 'Рейз 1-2x',
  'Call vs. overbet (≥ 1.001 pot)': 'Колл против овербета (≥ 1.001 банка)',
  'Call vs. 0.6-0.749 pot': 'Колл против 0.6-0.749 банка',
  'Call vs. bet ≤ 0.599 pot': 'Колл против бета ≤ 0.599 банка',
  'Fold vs. overbet (≥ 1.001 pot)': 'Фолд против овербета (≥ 1.001 банка)',
  'Fold vs. 0.6-0.749 pot': 'Фолд против 0.6-0.749 банка',
  'Fold vs. bet ≤ 0.599 pot': 'Фолд против бета ≤ 0.599 банка',
  'Raise 2-2.2bb': 'Рейз 2-2.2bb',
  'Raise 2.21-2.7bb': 'Рейз 2.21-2.7bb',
  'Raise 2.71-3bb': 'Рейз 2.71-3bb',
  'Raise ≥ 3.01bb': 'Рейз ≥ 3.01bb',
  '≤ 0.25 pot': '≤ 0.25 банка',
  '0.25-0.4 pot': '0.25-0.4 банка',
  '0.4-0.6 pot': '0.4-0.6 банка',
  '0.6-0.8 pot': '0.6-0.8 банка',
  '0.8-1 pot': '0.8-1 банка',
  'Min Raise': 'Минрейз',
  'Call vs. overbet': 'Колл против овербета',
  'Call vs. 0.75-1 pot': 'Колл против 0.75-1 банка',
  'Call vs. 0.6-0.75 pot': 'Колл против 0.6-0.75 банка',
  'Call vs. bet ≤ 0.6 pot': 'Колл против бета ≤ 0.6 банка',
  'Fold vs. overbet': 'Фолд против овербета',
  'Fold vs. 0.75-1 pot': 'Фолд против 0.75-1 банка',
  'Fold vs. 0.6-0.75 pot': 'Фолд против 0.6-0.75 банка',
  'Fold vs. bet ≤ 0.6 pot': 'Фолд против бета ≤ 0.6 банка',
  'Raise 2-2.5x': 'Рейз 2-2.5x',
  'Raise 2.51-3x': 'Рейз 2.51-3x',
  'Raise <2.2bb': 'Рейз <2.2bb',
  'Raise 2.2-2.7bb': 'Рейз 2.2-2.7bb',
  'Raise 2.7-3bb': 'Рейз 2.7-3bb',
  'Raise > 3bb': 'Рейз > 3bb',
  '#bet': ['бет', 'бета', 'бетов'],
  '#answer': ['ответ', 'ответа', 'ответов'],
};

export default entries;
