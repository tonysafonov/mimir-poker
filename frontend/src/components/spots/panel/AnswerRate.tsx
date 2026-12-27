/**
 * An answer row's block in the Spots panel (docs/specs/MODERN-UI.md "Spots" › "Panel"): how often
 * the answer came, against the field in the same spot and games, with its sample and interval. No
 * money: a line's money depends on how it ended. Text from lib/spots/panel.ts `rateBlock`. Props only.
 */
import { t } from '@/lib/i18n';
import { FIELD_HINT } from '@/lib/spots/column-row';
import type { RateBlock } from '@/lib/spots/panel';
import { cn } from '@/lib/utils';

export default function AnswerRate({ block }: { block: RateBlock }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-1">
      <div className="flex flex-col">
        <span className={cn('text-2xl', block.thin ? 'text-subtle-foreground' : 'text-foreground')} title={block.band ?? undefined}>{block.value}</span>
        {/* what the number is of, in words: the head's rate line already says the sentence */}
        <span className="text-label text-muted-foreground">{block.caption}</span>
      </div>
      {block.field && (
        <div className="flex flex-col" title={block.coverage ? `${FIELD_HINT} ${t('Covers {share} of your sample.', { share: block.coverage })}` : FIELD_HINT}>
          <span className="text-2xl text-muted-foreground">{block.field}</span>
          <span className="text-label text-muted-foreground">{t('field')}</span>
        </div>
      )}
      <span className={cn('text-xs', block.thin ? 'text-subtle-foreground' : 'text-muted-foreground')}>
        {block.sample}
        {block.band && ` · ${t('likely {band}', { band: block.band })}`}
        {block.thin && ` · ${t('few decisions: read it as a hint')}`}
      </span>
    </div>
  );
}
