import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import type { HandDetail } from '@/lib/api';
import { getElectronAPI, type ReplayRef } from '@/lib/electron';
import { bbUnits } from '@/lib/format';
import { t } from '@/lib/i18n';
import { request } from '@/lib/platform/connections';
import HandReplayer from './replayer/HandReplayer';

type Replay = {
  hand: HandDetail;
  step: number;
  quiz: boolean;
  position: string;
  to_call_bb: number;
  effective_stack_bb: number;
};

function Decision({ reference }: { reference: ReplayRef }) {
  const [reveal, setReveal] = useState(false);
  const [reason, setReason] = useState('');
  const { data, isError } = useQuery<Replay>({
    queryKey: ['mcp-replay', reference.token, reveal],
    queryFn: (): Promise<Replay> => request('replay', { ...reference, reveal }),
    gcTime: 0, staleTime: Infinity, retry: false,
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{data?.quiz ? t('How would you play?') : t('Hand replay')}</DialogTitle>
        <DialogDescription>
          {isError ? t('This replay expired. Ask your assistant to open it again.') : !data ? t('Loading…') :
            t('Decision for {position} · {stack} effective · {price} to call', {
              position: data.position, stack: bbUnits(data.effective_stack_bb, 2), price: bbUnits(data.to_call_bb, 2),
            })}
        </DialogDescription>
      </DialogHeader>
      {data && <>
        <HandReplayer key={String(reveal)} hand={data.hand} seatFacts={false} partial={data.quiz}
          initialStep={data.step + (reveal ? 1 : 0)} />
        {data.quiz && <div className="flex flex-wrap items-center gap-2">
          <Textarea rows={2} aria-label={t('Your reasoning')} value={reason} onChange={e => setReason(e.target.value)}
            placeholder={t('Your action and reasoning are private to this window.')} />
          <Button onClick={() => setReveal(true)}>{t('Reveal played action')}</Button>
        </div>}
        {reveal && reason && <p className="wrap-anywhere text-sm">{t('Your reasoning')} · {reason}</p>}
      </>}
    </>
  );
}

/** Only a reference crosses IPC. The quiz response stops before the decision. */
export default function McpReplay() {
  const { activeWorkspaceId } = useWorkspace();
  const [reference, setReference] = useState<ReplayRef | null>(null);
  useEffect(() => getElectronAPI()?.onMimirReplay?.(setReference), []);
  if (!reference) return null;
  return (
    <Dialog open onOpenChange={open => { if (!open) setReference(null); }}>
      <DialogContent className="max-h-[calc(var(--app-h)*0.94)] grid-cols-1 overflow-y-auto sm:max-w-3xl">
        {reference.workspace_id === activeWorkspaceId
          ? <Decision key={reference.token} reference={reference} />
          : <DialogHeader>
            <DialogTitle>{t('Hand replay')}</DialogTitle>
            <DialogDescription>{t('Switch to the database shared with MCP and request this replay again.')}</DialogDescription>
          </DialogHeader>}
      </DialogContent>
    </Dialog>
  );
}
