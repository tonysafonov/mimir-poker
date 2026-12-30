import type { Snapshot } from '@/components/hands/replayer/useReplayerState';

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** NL amounts are street totals, including chips already committed by the hero.
 * A short all-in does not reopen action unless cumulative raises reach a full raise.
 */
export function quizLimits(steps: Snapshot[]) {
  const last = steps[steps.length - 1];
  const hero = last.players.find(p => p.isHero)!;
  const high = round(Math.max(...last.players.map(p => p.currentBet)));
  const max = round(hero.currentBet + hero.stack);
  let increment = 1;
  let previous = 0;
  let acted = false;
  for (const step of steps) {
    if (step.street !== last.street) continue;
    const level = Math.max(...step.players.map(p => p.currentBet));
    if (step.event.kind === 'action' && step.event.isHero) acted = true;
    increment = Math.max(increment, round(level - previous));
    previous = level;
  }
  const call = round(Math.max(0, Math.min(high - hero.currentBet, hero.stack)));
  const reopened = !acted || !hero.lastAction || hero.lastAction.verb === 'check' || call >= increment;
  const opponent = last.players.some(p => !p.isHero && !p.isFolded && !p.isAllIn && p.stack > 0);
  const min = Math.min(max, round(high + increment));
  return { min, max, call, high, canBet: reopened && opponent && max > high };
}
