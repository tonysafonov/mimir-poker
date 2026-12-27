/**
 * Review, "Who was at the tables" (docs/specs/FIELD.md §5.3): the picked session's opponents per
 * hand by type next to the usual game, the names count and both samples, and a link into the
 * Field tab's Names part with the session kept. Two GET /api/opponents/field requests with the
 * General requests Review already builds (its session's and the usual game's). Tournaments: names
 * and hands only. Loading: one skeleton line; an error or a session without opponent seats renders
 * nothing (also in the landing demo when a request is not recorded). Model: lib/review/table-mates.ts.
 */
import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SESSION_LINK } from '@/lib/modern/filter';
import { opponentFieldQuery } from '@/lib/opponents/api';
import type { FieldParams } from '@/lib/opponents/types';
import {
  USUAL_HINT, namesText, perHandText, sessionSampleText, tableMates, tournamentText, usualPart, usualSampleText,
} from '@/lib/review/table-mates';
import { t } from '@/lib/i18n';

/** Where "See the names" goes: the Field tab's Names part (FIELD.md §2.1). */
const NAMES_PATH = '/field?view=names';

function Usual({ children }: { children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-help text-muted-foreground underline decoration-dotted underline-offset-2">{children}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{USUAL_HINT}</TooltipContent>
    </Tooltip>
  );
}

export default function TableMates({ session, usual, tournament, frame }: {
  /** The session's General request (Review's `stats.session`). */
  session: FieldParams;
  /** The usual game's General request (Review's `stats.usual`: the filter without the session). */
  usual: FieldParams;
  tournament: boolean;
  /** Puts the block in its place (Review's section with the heading); not called when nothing renders. */
  frame: (body: ReactNode) => ReactNode;
}) {
  const now = useQuery(opponentFieldQuery(session));
  // Tournaments say no usual figures: no second request
  const then = useQuery({ ...opponentFieldQuery(usual), enabled: !tournament });

  if (now.isError || (!tournament && then.isError)) return null;
  if (now.isPending || (!tournament && then.isPending)) {
    return frame(<Skeleton className="h-4 w-full max-w-96" aria-busy aria-label={t('Loading who was at the tables')} />);
  }
  const mates = tableMates(now.data, tournament ? null : then.data);
  if (!mates) return null;

  const link = (
    <Button variant="link" size="sm" className="h-auto self-start px-0" asChild>
      <Link to={NAMES_PATH} state={SESSION_LINK}><Users aria-hidden />{t('See the names')}</Link>
    </Button>
  );

  if (mates.kind === 'tournament') {
    return frame(
      <div className="flex flex-col gap-1">
        <p className="text-sm text-foreground tabular-nums">{tournamentText(mates)}</p>
        {link}
      </div>,
    );
  }
  const usualSample = usualSampleText(mates);
  return frame(
    <div className="flex flex-col gap-1">
      <p className="text-sm text-foreground tabular-nums">
        {mates.pairs.map((p, i) => (
          <Fragment key={p.type}>
            {i > 0 && ' · '}
            {p.label} {perHandText(p.session)}
            {p.showUsual && p.usual !== null && <> <Usual>{usualPart(p.usual)}</Usual></>}
          </Fragment>
        ))}
        {' · '}
        {namesText(mates.names)}
      </p>
      <p className="text-xs text-subtle-foreground tabular-nums">
        {sessionSampleText(mates)}
        {usualSample && <> · <Usual>{usualSample}</Usual></>}
      </p>
      {link}
    </div>,
  );
}
