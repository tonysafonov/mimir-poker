import type { Dictionary } from '..';

/** The Ranges tab: the decision grid, its legend, the target panel, the postflop table. */
const entries: Dictionary = {
  // the head
  'Show the hands of this filter, the selection included': 'Показать раздачи этого фильтра вместе с выбором',
  '{decision}: how often you took it, of every hand of the spot': '{decision}: как часто вы его принимали, из всех раздач спота',
  'Selected {n} {noun}': 'Выбрано: {n} {noun}',
  'Selected on the {street}': 'Выбрано на улице «{street}»',
  'The comparison is not drawn on Ranges: the grid and the table show the filter’s own hands.': 'Сравнение на «Диапазонах» не рисуется: сетка и таблица показывают только раздачи фильтра.',
  // the grid
  'What it won': 'Что принесло',
  'Hands per starting hand': 'Раздачи по стартовым рукам',
  'Reading each hand’s decisions…': 'Читаем решения по каждой руке…',
  'What the cells show': 'Что показывают клетки',
  'Profit': 'Прибыль',
  'Action Profit per hand, bb: what the decisions won against folding': 'Action Profit на раздачу, bb: сколько решения выиграли по сравнению с фолдом',
  'Point at a hand to read it. Press to select, drag to paint, shift for a rectangle.': 'Наведите на руку, чтобы прочитать её. Нажатие выбирает, протяжка закрашивает, с Shift — прямоугольник.',
  '{cls}: no hands': '{cls}: нет раздач',
  '{n} without a decision': '{n} без решения',
  '{value} bb per hand': '{value} bb на раздачу',
  '{known} of the {hands} hands have known cards; the grid reads those.': 'Известные карты в {known} из {hands} раздач; сетка читает их.',
  'Facing an open raise': 'Против опен-рейза',
  'No decision in the filter, so the grid only counts the hands dealt. Pick a spot to see what you do with each hand.': 'В фильтре нет решения, поэтому сетка только считает сданные руки. Выберите спот, чтобы увидеть, что вы делаете с каждой рукой.',
  'The filter ends on something that is not a decision of yours, so the grid counts its hands.': 'Фильтр кончается не на вашем решении, поэтому сетка считает его раздачи.',
  'This spot’s decision can’t be split by starting hand here, so the grid counts its hands.': 'Решение этого спота здесь нельзя разложить по стартовым рукам, поэтому сетка считает его раздачи.',
  'Step back: every decision': 'Шаг назад: все решения',
  'The filter ends on your “{action}”: every hand here took it, so the grid counts them. Step back to see how each hand splits between the decisions.': 'Фильтр кончается на вашем действии «{action}»: оно есть в каждой раздаче, поэтому сетка их считает. Сделайте шаг назад, чтобы увидеть, как каждая рука делится между решениями.',
  'No hands in this spot. Go back a step or widen the date and stakes.': 'В этом споте нет раздач. Вернитесь на шаг или расширьте даты и лимиты.',
  // the legend
  'Show': 'Показать',
  'Decision shown': 'Показанное решение',
  'Shade: how often the hand was dealt here, against its share of all starting hands. The number is its hands.': 'Оттенок: как часто рука сдавалась здесь по сравнению с её долей среди всех стартовых рук. Число — её раздачи.',
  'Profit per hand of all the decisions with it, in bb: green above zero, red below. Action Profit counts what a decision won against folding.': 'Прибыль на раздачу по всем решениям с этой рукой, в bb: зелёный выше нуля, красный ниже. Action Profit считает, сколько решение выиграло по сравнению с фолдом.',
  'A fold is the zero line: Action Profit counts what a decision won against folding.': 'Фолд — это нулевая линия: Action Profit считает, сколько решение выиграло по сравнению с фолдом.',
  'Profit per hand of this decision with it, in bb: green above zero, red below.': 'Прибыль на раздачу этого решения с этой рукой, в bb: зелёный выше нуля, красный ниже.',
  'Each decision is a band as wide as its share, the most aggressive at the left. An empty part had no decision of yours.': 'Каждое решение — полоса шириной в его долю, самое агрессивное слева. Пустая часть — раздачи без вашего решения.',
  'The fill rises with the share of this decision; the number is that share.': 'Заливка поднимается на долю этого решения; число — эта доля.',
  'Faded: under {n} hands, too few to read.': 'Бледные: меньше {n} раздач, слишком мало, чтобы читать.',
  // the target
  'Against your target': 'Против вашей цели',
  'Draw on the grid': 'Рисовать на сетке',
  'Done drawing': 'Готово',
  'Dashed outline: in the target.': 'Пунктирная рамка: в цели.',
  'Read from the hands you played at this decision: a fold is not played.': 'Считается по рукам, которые вы сыграли в этом решении: фолд не считается сыгранной рукой.',
  // the postflop table
  '{n} hands on the {street} with known cards': '{n} раздач с известными картами на улице «{street}»',
  'Clear the selection ({count})': 'Снять выбор ({count})',
  'Hand values on the {street}': 'Сила рук на улице «{street}»',
  'Hand value': 'Сила руки',
  'Of the known hands on this street': 'Из известных рук на этой улице',
  'Action Profit: what the decision won against folding at that point, bb per hand': 'Action Profit: сколько решение выиграло по сравнению с фолдом в этот момент, bb на раздачу',
  'Profit, bb per hand': 'Прибыль, bb на раздачу',
  'weak': 'слабая',
  'No hands with known cards reached the {street} in this filter.': 'В этом фильтре нет раздач с известными картами на улице «{street}».',
  'Faded rows have under {n} hands.': 'Бледные строки — меньше {n} раздач.',
  'Weak counts known hands below middle pair, excluding hands that play the board. Hidden cards limit what this tells you about bluffing.': 'Доля рук слабее средней пары среди известных рук. Руки, в которых играет борд, не считаются слабыми. Скрытые карты мешают точно оценить частоту блефа.',
  'Average Action Profit per hand in the weak groups only.': 'Средний Action Profit за раздачу только по слабым рукам на этой улице.',
  'Equity and the result of the hand do not affect the label.': 'Эквити и результат раздачи на пометку не влияют.',
  'No weak groups on this street.': 'На этой улице нет слабых групп.',
};

export default entries;
