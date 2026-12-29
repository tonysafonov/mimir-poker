import type { OpenExample } from './types';

export function calculation(key: string, ru: boolean) {
  const l = (en: string, translation: string) => ru ? translation : en;
  const handCount = l('Hands in the selection', 'Раздачи в выборке');
  const flop = l('Hands with a flop action', 'Раздачи с действием на флопе');
  const showdowns = l('Showdowns after a flop action', 'Вскрытия после действия на флопе');
  const details = (formula: string, numerator: string, denominator: string, sample: string, data: string, answer: string) => {
    const examples: OpenExample[] = [{ steps: [data, answer], effect: 'input', explanation: sample }];
    return { formula, numerator, denominator, sample, examples };
  };
  switch (key) {
    case 'hands': return details(l('Count eligible hands', 'Количество подходящих раздач'), '', '', handCount,
      l('12 hands played, 3 outside the date filter', 'Сыграно 12 раздач, 3 за пределами выбранного периода'), '12 − 3 = 9');
    case 'bb100': return details('100 × Σ bb / N', l('Net winnings in big blinds, converted per hand', 'Чистый результат в блайндах каждой раздачи'),
      handCount, handCount, l('Net +12 bb across 400 hands', 'За 400 раздач результат +12 бб'), '100 × 12 / 400 = 3 bb/100');
    case 'four_bet_range': return details('Open Raise % × 4-Bet % / 100', l('First raises × 4-bets', 'Первые рейзы × 4-беты'),
      l('Open opportunities × 4-bet opportunities', 'Возможности открытия × возможности 4-бета'),
      l('The smaller opportunity count. Both rates must be defined.', 'Меньшее из двух чисел возможностей. Нужны обе частоты.'),
      'Open Raise 20/100 · 4-Bet 3/10', '20 × 30 / 100 = 6%');
    case 'af': return details('(Bet + Raise) / Call', l('Bet hands plus raise hands', 'Руки со ставкой плюс руки с рейзом'),
      l('Hands with a call', 'Руки с коллом'), l('Sum of all three counts. A bet and a raise in one hand contribute twice.', 'Сумма трёх счётчиков. Ставка и рейз в одной руке дают два вклада.'),
      'Bet 6 · Raise 2 · Call 4', '(6 + 2) / 4 = 2');
    case 'afq': return details(l('100 × (Bet or Raise) / Action, %', '100 × (ставка или рейз) / действие, %'),
      l('Hands with a bet or a raise', 'Руки со ставкой или рейзом'), l('Hands with any action', 'Руки с любым действием'),
      l('Once per hand on this street. Checks and folds count.', 'Один раз за руку на этой улице, включая чеки и фолды.'),
      l('7 aggressive hands out of 20', 'Агрессия в 7 руках из 20'), '100 × 7 / 20 = 35%');
    case 'vs_missed_cbet': return details(l('100 × (bets IP + bets OOP) / opportunities, %', '100 × (ставки IP + ставки OOP) / возможности, %'),
      l('Bets on flop IP plus turn OOP', 'Ставки на флопе IP плюс тёрн OOP'), l('Combined opportunities', 'Возможности обеих линий'),
      l('Pool the counts before dividing.', 'Сначала сложите счётчики обеих линий.'), 'IP 9/30 · OOP 5/10', '100 × (9 + 5) / (30 + 10) = 35%');
    case 'wtsd': return details(l('100 × showdowns / flop actions, %', '100 × вскрытия / руки с действием на флопе, %'), showdowns, flop, flop,
      l('30 showdowns after 100 eligible flops', '30 вскрытий после 100 подходящих флопов'), '100 × 30 / 100 = 30%');
    case 'wsd': return details(l('100 × won showdowns / showdowns, %', '100 × победы на вскрытии / вскрытия, %'),
      l('Wins at showdown, including splits', 'Победы на вскрытии, включая делёж банка'), showdowns, showdowns,
      l('18 wins in 30 qualifying showdowns', '18 побед из 30 подходящих вскрытий'), '100 × 18 / 30 = 60%');
    case 'wwsf': return details(l('100 × wins / hands with flop action, %', '100 × победы / руки с действием на флопе, %'),
      l('Wins with or without showdown', 'Победы со вскрытием и без'), flop, flop,
      l('16 wins at showdown, 25 without, 100 eligible flops', '16 побед на вскрытии, 25 без него, 100 подходящих флопов'), '100 × (16 + 25) / 100 = 41%');
    default: throw new Error('Unknown expression ' + key);
  }
}
