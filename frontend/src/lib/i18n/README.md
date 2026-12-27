# Interface language

English text in the code is the key. `ru/<area>.ts` maps it to Russian. A text with no entry shows in
English, so nothing breaks while a translation is missing, and `npm run lint` lists what is missing.

## How to mark a text

| Case | Write |
|---|---|
| A text in JSX, a prop, a toast, a constant, a pure model | `t('Import hands')` |
| A value inside | `t('Showing {shown} of {total} hands', { shown, total })` |
| An element inside a sentence | `tx('Open {link} to start', { link: <a>…</a> })` from `lib/i18n/react` |
| One English word, two translations | `tc('verb', 'Open')`, dictionary key `verb\|Open` |
| A label that comes from the backend | `st(row.label)` (the API stays English; entries in `ru/server.ts`) |
| A noun after a number | `plural(n, 'hand')`, dictionary key `#hand` with three forms |

`t` takes a literal, never a variable or a template with `${}`: the check reads the keys from the source.
For a label held in a data table, keep the English in the table and call `t(row.label)` where it is
drawn only if the table is closed and every value has an entry; add a comment-free `t('…')` in the
table itself when the value is display-only.

## What must stay English

- Anything the code compares, stores, sends or uses as a key: ids, enum values, union types, `label`
  fields read by logic, localStorage values, request bodies, filenames of exports. Translate where it
  is drawn, not where it is defined. A value compared with `===` or typed as a string union is never
  wrapped.
- **Short stat names in the matrix and reports**: VPIP, PFR, 3-Bet, 4-Bet, Fold to 3-Bet, Continuation Bet, Raise 1st In, Open Raise,
  WTSD, W%SD, WWSF, Steal, Squeeze, Donk Bet, Won Hand, Action Profit, Stat Value and the rest of the
  General screen and Reports stat sets. Players know them in English. Translate the longer explanatory titles in
  `general-titles.ts` with `tc('stat', …)`, keeping abbreviations and seat codes intact.
- Abbreviations: EP, MP, CO, BTN, SB, BB, EV, ROI, ABI, ITM, bb, bb/100, NL, ICM, HUD.
- Room names, product names (Hand2Note, PokerTracker, Holdem Manager, GGPoker), "Mimir Poker".
- Hand notation, card ranks, numbers, the hand text of the replayer's Raw and Text views.
- Line letters of the spot map (`lib/spots/lines.ts`): X B C R F for your check, bet, call, raise,
  fold and x b c r f for the opponents', joined by `·` ("X·b·C"), the same in Russian. Only the
  words under them are translated (whole phrases per pair, "they bet, you call").
- Legacy Extras screens and the `/design` gallery: not translated. The landing has its own English and Russian copy (`landing/i18n.ts`, `tr(en, ru)`, served at `/` and `/ru`) that follows this glossary; its live demo runs the app in the page's language (`demo.html?lang=ru`).

Numbers keep the dot as the decimal separator (bb/100, percents, money), as players see them in
every tracker. Dates and whole-number grouping follow the language.

## Glossary

| English | Русский |
|---|---|
| hand (a dealt hand, a row in a list, a count) | раздача (`#hand`: раздача, раздачи, раздач) |
| hand (hole cards, a holding, "offsuit aces") | рука |
| spot | спот |
| the field | поле |
| regular, regs | рег, реги |
| fish | фиш, фиши |
| player, opponent, villain | игрок, оппонент, оппонент |
| hero (role word) | герой; the account name Hero stays |
| session | сессия |
| stakes | лимиты |
| game type | тип игры |
| cash | кэш |
| tournament | турнир |
| buy-in, re-entry, bounty, knockout | бай-ин, ре-энтри, баунти, нокаут |
| rake, rakeback | рейк, рейкбек |
| all-in | олл-ин |
| preflop, flop, turn, river | префлоп, флоп, тёрн, ривер |
| showdown | шоудаун |
| pot | банк |
| stack | стек |
| small blind, big blind, button, cutoff | малый блайнд, большой блайнд, баттон, катофф |
| early / middle position | ранняя / средняя позиция |
| fold, call, raise, check, bet (a decision word outside a stat name) | фолд, колл, рейз, чек, бет |
| check behind, check back | прочекать следом (a title: чек позади) |
| single-raised pot | рейз-банк |
| range, target range | диапазон, целевой диапазон |
| hand group | группа рук |
| filter, situation | фильтр, ситуация |
| report, split, breakdown | отчёт, разбивка, разбивка |
| sample | выборка |
| workspace | рабочая область |
| database | база данных, база |
| checkpoint | чекпойнт |
| import, auto-import | импорт, автоимпорт |
| note, tag, mark | заметка, тег, отметка |
| marked hands | отмеченные раздачи |
| replay, replayer | повтор, реплеер |
| badge, level | значок, уровень |
| Home, Focus, Review | Главная, Фокус, Разбор |
| Spots, Ranges, Hands, Results, Stats | Споты, Диапазоны, Раздачи, Результаты, Статистика |
| Field (the tab), Import, Databases, Settings | Поле, Импорт, Базы данных, Настройки |
| Names (the Field's part), All opponents | Ники, Все оппоненты |
| No type, By marker | Без типа, По метке |
| Against everyone, Against you, Against others | Против всех, Против вас, Против других |
| Needs (the needed fold share) | Нужно |
| Everyone folded, Called, Raised | Все сбросили, Колл, Рейз |
| Worth a look | Стоит посмотреть |
| Seat numbers as of now | Цифры места на сейчас |
| Reports, Statistics, Sessions, Configuration | Отчёты, Статистика, Сессии, Настройки |
| Clean view, Compare, Saved spots | Чистый вид, Сравнение, Сохранённые споты |

Style: short and plain, the way a poker player talks; address the reader as «вы» only where English
says "you", in lower case; no «Вы», no «данный», no «осуществить». Use «ё» in тёрн, ещё, всё. Buttons
are verbs in the infinitive or imperative as fits the place, and one form throughout a screen. Keep
the length near the English: columns and bars are dense.
