import type { OpenExample } from './types';

// Prefixes end at or after the measured decision. The test replays all three
// outcomes with the actual parser and matcher for every action and seat.
export function actionExamples(samples: string[][], ru: boolean, rule: string): OpenExample[] {
  const verbs: Record<string, string> = ru
    ? { R: 'рейз до', F: 'фолд', C: 'колл', B: 'ставка', X: 'чек' }
    : { R: 'raise to', F: 'fold', C: 'call', B: 'bet', X: 'check' };
  const streets = ru ? ['Префлоп', 'Флоп', 'Тёрн', 'Ривер'] : ['Preflop', 'Flop', 'Turn', 'River'];
  const effects = ['case', 'miss', 'excluded'] as const;
  const explanations = ru
    ? ['У игрока была возможность, и он выбрал это действие.', 'Возможность была, но игрок выбрал другое действие.', 'Для игрока не возникло решения, подходящего под правило.']
    : ['The player had a chance and took the action.', 'The player had a chance and chose another action.', 'The player had no decision qualifying under this rule.'];
  function excluded(script: string) {
    if (script.endsWith('BTN F, SB F')) return ru ? 'Все сфолдили до BB. Решения у него не было.' : 'Everyone folded to the big blind, who had no decision.';
    if (script.includes('R100')) return ru ? 'Рейз покрывает стек. Остались только колл и фолд.' : 'The raise covers the stack, leaving only a call or fold.';
    if (/^(C0[123]|M0[12])$/.test(rule)) return ru ? 'BB поставил первым. У рейзера уже нет выбора между чеком и ставкой.' : 'BB led first. The raiser can no longer choose between checking and betting.';
    if (/^(C0[45678]|C15|RC0[78])$/.test(rule)) return ru ? 'Агрессор прочекал. Ставки для ответа не было.' : 'The aggressor checked. There was no bet to answer.';
    if (/^C(09|10|11)$/.test(rule)) return ru ? 'В банке был один рейз. Для этой строки нужен 3-бет.' : 'This pot had only one raise. The row requires a 3-bet.';
    if (rule === 'C12') return ru ? 'На префлопе не было рейзера.' : 'There was no preflop raiser.';
    if (rule === 'C13' || rule === 'C14') return ru ? 'В примере не дошли до нужной улицы.' : 'The example never reached this street.';
    if (rule === 'P01' || rule === 'P02' || rule === 'P22') return ru ? 'До решения уже был рейз.' : 'There was already a raise before this decision.';
    if (rule.startsWith('P25') || rule.startsWith('P26')) return ru ? 'Баттон сыграл лимп, поэтому ответа на стил нет.' : 'The button limped. There is no steal to answer.';
    if (rule === 'M03' || rule === 'M04' || rule === 'M05' || rule.startsWith('N')) return ru ? 'Префлоп-рейзер поставил на флопе. Пропуска контбета нет.' : 'The preflop raiser bet the flop. No c-bet was missed.';
    if (rule === 'RC01' || rule === 'RM01') return ru ? 'BB принял рейз коллом. Инициатива осталась у BTN.' : 'BB called the raise. The button kept the initiative.';
    if (rule === 'RC02' || rule === 'RC03') return ru ? 'Предыдущая улица прошла без ставки.' : 'The previous street checked through.';
    return explanations[2];
  }
  return samples.map(([seat, script], index) => {
    const steps = [(ru ? 'Считаем для ' : 'Measuring ') + seat + ' · 100 bb'];
    script.split(' | ').forEach((street, i) => {
      for (const action of street.split(', ')) {
        const [actor, move] = action.split(' ');
        const size = move.length > 1 ? ' ' + move.slice(1) + ' bb' : '';
        steps.push(streets[i] + ' · ' + actor + ' ' + verbs[move[0]] + size);
      }
    });
    return { steps, effect: effects[index], explanation: seat + ' · ' + (index === 2 ? excluded(script) : explanations[index]) };
  });
}
