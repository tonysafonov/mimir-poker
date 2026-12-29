/** Only the fictional action examples have one binary opportunity per example. */
export function tally(effects: string[]) {
  const hits = effects.filter(effect => effect === 'case').length;
  const opportunities = hits + effects.filter(effect => effect === 'miss').length;
  return opportunities ? hits + ' / ' + opportunities + ' = ' + Math.round(100 * hits / opportunities) + '%' : '—';
}
