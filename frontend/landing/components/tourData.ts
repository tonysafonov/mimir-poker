import type { HandDetail } from '@/lib/api';

// Existing recordings from bench_sample_20k. The recorder changes the keys if a request changes.
// Each hand has a river bet immediately followed by Hero's decision.
export const recordings = [
  '814ca5123dc45692', '4db7bbace5cddfab', '80be0003118ae342',
  '158923e35570dd7e', '1ba21473008677b2', '09039c525e2de7de',
];
export const totalsKey = '99dce1b431254938';
export const metrics = ['three_bet', 'vpip', 'pfr'] as const;
export type Metric = typeof metrics[number];
type Total = { hits: number; opps: number };
export type TourData = { hands: HandDetail[]; stats: Record<Metric, Total> };

export function example(hand: HandDetail) {
  const hero = hand.players.find(p => p.is_hero)!;
  const preflop = hand.actions.filter(a => a.street === 'preflop');
  const action = preflop.find(a => a.is_hero && ['raise', 'call'].includes(a.action))!;
  const raised = action.action === 'raise';
  const threeBet = raised && preflop.slice(0, preflop.indexOf(action)).some(a => a.action === 'raise');
  const betIndex = hand.actions.findIndex(a => a.street === 'river' && a.action === 'bet');
  return { hero, action, raised, threeBet, betIndex };
}

export function samples(hands: HandDetail[], metric: Metric) {
  return hands.filter(hand => {
    const { raised, threeBet } = example(hand);
    return metric === 'vpip' || (metric === 'pfr' ? raised : threeBet);
  });
}

export async function loadTour(signal: AbortSignal): Promise<TourData> {
  async function read(key: string) {
    const response = await fetch('/demo/r/' + key + '.json', { signal });
    if (!response.ok) throw new Error('Missing demo response');
    return response.json();
  }
  const [summary, ...hands] = await Promise.all([totalsKey, ...recordings].map(read));
  return { stats: summary.stats, hands };
}
