/** The equity a call needs against the typical open. Arithmetic on the amounts in the hands, not a norm. */
import { t } from '@/lib/i18n';
import { fixed, grouped, pct } from '@/lib/format';
import Hint from './Hint';
import type { OpenPrice } from './model';

export default function CallPrice({ price }: { price: OpenPrice }) {
  return (
    <section aria-label={t('Call price')} className="flex w-56 shrink-0 flex-col brand-panel p-gutter">
      <h2 className="text-label text-muted-foreground">
        <Hint hint={t('Equity a call needs against the median open of the latest {n} hands. Small blind counted as 0.5 bb. No rake.', { n: grouped(price.opens) })}>{t('Call price')}</Hint>
      </h2>
      <p className="text-xl font-semibold text-foreground">{pct(price.needed, 0)}</p>
      <p className="text-xs text-muted-foreground">{t('{call} into {pot}', { call: `${fixed(price.call_bb, 1)} bb`, pot: `${fixed(price.pot_bb, 1)} bb` })}</p>
      <p className="text-xs text-muted-foreground">{t('Open {amount}', { amount: `${fixed(price.open_bb, 1)} bb` })}</p>
    </section>
  );
}
