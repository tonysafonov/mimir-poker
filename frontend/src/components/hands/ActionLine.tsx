import type { ActionToken } from '@/lib/hands/action-words';
import { cn } from '@/lib/utils';

/**
 * Action tokens in words ("call · raise 4.5 · 3-bet 14"; lib/hands/action-words.ts), the row
 * player's drawn stronger, an all-in in the all-in colour. Hand lists and the reader's rows.
 */
export default function ActionLine({ tokens, className }: { tokens: readonly ActionToken[]; className?: string }) {
  if (tokens.length === 0) return null;
  return (
    <span className={cn('whitespace-nowrap', className)}>
      {tokens.map((tok, i) => (
        <span key={i}>
          {i > 0 && <span aria-hidden className="px-0.5 text-subtle-foreground">·</span>}
          <span className={cn(tok.own ? 'font-semibold text-foreground' : 'text-muted-foreground', tok.kind === 'allin' && 'text-act-allin')}>
            {tok.text}
          </span>
        </span>
      ))}
    </span>
  );
}
