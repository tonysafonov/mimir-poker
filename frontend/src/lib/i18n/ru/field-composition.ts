import type { Dictionary } from '..';

/** The Field tab's "Who sits with you" (composition now and over time) and Review's "Who was at the tables". */
const entries: Dictionary = {
  // who sits with you: now
  'Who sits with you': 'Кто сидит с вами',
  'Who sits with {name}': 'Кто сидит с {name}',
  'Who sits with you failed': 'Не удалось загрузить, кто сидит с вами',
  'Regs': 'Реги',
  'Fish': 'Фиш',
  'cohort|Fish': 'Фиши',
  'No type': 'Без типа',
  '{n} opponents per hand over {hands}': '{n} оппонента на раздачу за {hands}',
  '{seats} seats · {names}': 'мест: {seats} · {names}',
  '{n} per hand': '{n} на раздачу',
  '{share} of seats · {names}': '{share} мест · {names}',
  '{types} per hand over {hands}': '{types} на раздачу за {hands}',
  '{seats} opponent seats · {names} · {n} per hand': 'мест оппонентов: {seats} · {names} · {n} на раздачу',
  'No opponent seats in these hands.': 'В этих раздачах нет мест оппонентов.',
  'No hands for {name}.': 'Нет раздач для {name}.',

  // over time
  'By month': 'По месяцам',
  'By week': 'По неделям',
  'Buckets': 'Периоды',
  'Updating…': 'Обновление…',
  'Try again': 'Повторить',
  'All': 'Все',
  'Every hand of the filter': 'Все раздачи фильтра',
  'Week of {date}': 'Неделя с {date}',
  'Showing the newest {n} {unit}.': 'Показаны последние {n} {unit}.',
  'Types as your rule reads the players today.': 'Типы — такие, какими ваше правило видит игроков сегодня.',
  'Tournaments: the field is not split by type.': 'Турниры: поле не делится по типам.',
  'No hands in these dates.': 'В эти даты раздач нет.',
  '{types} per hand': '{types} на раздачу',
  '{type} per hand': '{type} на раздачу',
  '{n} opponents per hand': '{n} оппонента на раздачу',
  '{value} bb/100': '{value} bb/100',
  '{value} [{lo}–{hi}]': '{value} [{lo}–{hi}]',
  '{value} [{lo} to {hi}]': '{value} [от {lo} до {hi}]',
  'under {n} hands: drawn faint': 'меньше {n} раздач: бледным',
  '{type}: {n} per hand · {names}': '{type}: {n} на раздачу · {names}',
  'Opponents: {n} per hand · {names}': 'Оппоненты: {n} на раздачу · {names}',
  'Hands with a fish: {share}': 'Раздачи с фишем: {share}',
  'Hands with only regs: {share}': 'Раздачи только с регами: {share}',
  'Won: {value} bb/100': 'Выигрыш: {value} bb/100',
  'All-in EV: {value} bb/100': 'EV олл-инов: {value} bb/100',
  'Rake paid: {value} bb/100': 'Рейк: {value} bb/100',
  'Intervals are 95%.': 'Интервалы 95%.',
  'Click to open these hands in Results.': 'Нажмите, чтобы открыть эти раздачи в Результатах.',
  "Outside the filter's dates: nothing to open.": 'Вне дат фильтра: открыть нечего.',
  'Opponents per hand': 'Оппонентов на раздачу',
  'Your bb/100, right axis': 'Ваш bb/100, правая ось',
  "{name}'s bb/100, right axis": 'bb/100 {name}, правая ось',
  'Hands, right axis': 'Раздачи, правая ось',
  'Faint: under {n} hands': 'Бледным: меньше {n} раздач',

  // Review: who was at the tables
  'Who was at the tables': 'Кто сидел за столами',
  'Loading who was at the tables': 'Загружаем, кто сидел за столами',
  'Usual: your hands of this filter outside this session.': 'Обычно: ваши раздачи этого фильтра вне этой сессии.',
  '(usual {n})': '(обычно {n})',
  'This session: {hands}': 'Эта сессия: {hands}',
  'usual: {hands}': 'обычно: {hands}',
  '{names} at your tables · {hands}': '{names} за вашими столами · {hands}',
  'See the names': 'Посмотреть ники',

  '#name': ['ник', 'ника', 'ников'],
  '#hand': ['раздача', 'раздачи', 'раздач'],
  '#month': ['месяц', 'месяца', 'месяцев'],
  '#week': ['неделя', 'недели', 'недель'],

  // the over-time chart's rate line (FIELD.md §5.2)
  'interval too wide to draw': 'интервал слишком широк, чтобы рисовать',
  'No point where the bb/100 interval is wider than ±{n}': 'Нет точки, где интервал bb/100 шире ±{n}',
};

export default entries;
