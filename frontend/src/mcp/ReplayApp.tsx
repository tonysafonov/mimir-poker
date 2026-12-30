import '@/index.css';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { HandDetail } from '@/lib/api';
import { installLocale, pickLocale, t } from '@/lib/i18n';
import study from '@/lib/i18n/ru/study';
import hands from '@/lib/i18n/ru/hands';
import { bb } from '@/lib/format';
import HandReplayer from '@/components/hands/replayer/HandReplayer';
import { PlayingCard } from '@/components/hands/replayer/Cards';
import type { ReplayerState } from '@/components/hands/replayer/useReplayerState';
import { Button } from '@/components/ui/button';
import { quizLimits } from './quiz';

type Timeline = {
  hand: HandDetail; step: number; quiz: boolean; token?: string;
  position: string; effective_stack_bb: number; to_call_bb: number;
};
type Result = {
  isError?: boolean;
  structuredContent?: { board: string[]; cards: string[]; position: string; pot_bb: number; to_call_bb: number };
  _meta?: { 'mimir/replay'?: Timeline };
};

const amount = (n: number) => bb(n, 2) + ' bb';
const send = (message: object) => parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
let serial = 1;
let pending: { id: number; finish: (result?: Result) => void } | undefined;

function reveal(token: string, callback: (view?: Timeline) => void) {
  const id = ++serial;
  const timer = window.setTimeout(() => {
    if (pending?.id === id) pending.finish();
  }, 30000);
  pending = { id, finish(result) {
    clearTimeout(timer);
    pending = undefined;
    const view = result?._meta?.['mimir/replay'];
    callback(view && !view.quiz ? view : undefined);
  } };
  send({ id, method: 'tools/call', params: { name: 'show', arguments: { surface: 'inline', reveal_token: token } } });
}

function Quiz({ state, choose }: { state: ReplayerState; choose: (answer: string) => void }) {
  const { high, call, canBet, min, max } = quizLimits(state.snapshots);
  const [size, setSize] = useState(String(min));
  const hero = state.current.players.find(p => p.isHero);
  const raise = high > 0 ? t('Raise to') : t('Bet');
  const valid = Number(size) >= min && Number(size) <= max;
  if (state.currentStep !== state.snapshots.length - 1) {
    return <Button variant="secondary" onClick={state.goToEnd}>{t('Back to decision')}</Button>;
  }
  return <div className="space-y-2 rounded-card border bg-surface-sunken p-3">
    <strong className="text-sm">{hero?.position} · {t('Your move')}</strong>
    <div className="flex flex-wrap items-center gap-2">
      {call > 0 && <Button variant="outline" onClick={() => choose(t('Fold'))}>{t('Fold')}</Button>}
      <Button variant="secondary" onClick={() => choose(call ? t('Call') + ' ' + amount(call) : t('Check'))}>
        {call ? t('Call') + ' ' + amount(call) : t('Check')}
      </Button>
      {canBet && <>
        <Button disabled={!valid} onClick={() => choose(raise + ' ' + amount(Number(size)))}>{raise}</Button>
        <label className="flex items-center gap-1 text-xs">
          <input type="number" aria-label={t('Size in bb')} min={min} max={max} step="any" value={size}
            className="w-24 rounded-control border bg-background px-2 py-1.5 text-sm"
            onChange={e => setSize(e.target.value)} /> {'bb'}
        </label>
        <Button variant="outline" onClick={() => choose(t('all-in') + ' ' + amount(max))}>{t('all-in')} · {amount(max)}</Button>
      </>}
    </div>
    {canBet && !valid && <p role="alert" className="text-xs">{amount(min)} – {amount(max)}</p>}
  </div>;
}

function Replay({ initial }: { initial: Timeline }) {
  const [view, setView] = useState(initial);
  const [answer, choose] = useState('');
  const [status, setStatus] = useState<'idle' | 'busy' | 'failed'>('idle');
  return <main className="mx-auto max-w-3xl space-y-2 p-3">
    <header className="flex flex-wrap items-center justify-between gap-1 text-sm">
      <strong>{'Mimir Poker'} · {view.quiz ? t('Practice decision') : t('Replay')}</strong>
      {view.quiz && <span className="text-muted-foreground">{view.position} · {t('Effective stack')} {amount(view.effective_stack_bb)}</span>}
    </header>
    <HandReplayer key={String(view.quiz)} hand={view.hand} partial={view.quiz} seatFacts={false}
      initialStep={view.step + (initial.quiz && !view.quiz ? 1 : 0)}
      decision={state => (answer ? <div className="flex flex-wrap items-center gap-2 rounded-card border p-2 text-sm">
        <strong>{t('Your choice')} · {answer}</strong>
        {view.quiz && <>
          <Button variant="ghost" disabled={status === 'busy'} onClick={() => choose('')}>{t('Change choice')}</Button>
          {view.token && <Button disabled={status === 'busy'} onClick={() => {
            setStatus('busy');
            reveal(view.token!, next => {
              if (next) setView(next);
              setStatus(next ? 'idle' : 'failed');
            });
          }}>{status === 'busy' ? '…' : t('Show played move')}</Button>}
          {status === 'failed' && <span role="alert">{t('Cannot reveal here. Request a new replay in chat.')}</span>}
        </>}
      </div> : view.quiz ? <Quiz state={state} choose={choose} /> : null)} />
  </main>;
}

const root = createRoot(document.getElementById('root')!);
let ready = false;
let latest: Result | undefined;
function render() {
  if (!ready || !latest) return;
  const view = latest._meta?.['mimir/replay'];
  const frame = latest.structuredContent;
  if (!latest.isError && view) root.render(<Replay key={++serial} initial={view} />);
  else if (!latest.isError && frame) root.render(<main className="space-y-2 p-3 text-sm">
    <strong>{'Mimir Poker'} · {frame.position} · {t('Pot')} {amount(frame.pot_bb)}</strong>
    <div className="flex gap-1">{frame.board.map(card => <PlayingCard key={card} card={card} size="board" />)}</div>
    <div className="flex gap-1">{frame.cards.map(card => <PlayingCard key={card} card={card} size="hero" />)}</div>
    <p>{t('To call')} {amount(frame.to_call_bb)}</p>
  </main>);
  else root.render(<p role="alert">{t('Could not load the hand.')}</p>);
}

const observer = new ResizeObserver(() => {
  if (ready) send({ method: 'ui/notifications/size-changed', params: { height: document.body.offsetHeight } });
});
observer.observe(document.body);
window.addEventListener('message', event => {
  const m = event.data;
  if (event.source !== parent || m?.jsonrpc !== '2.0') return;
  if (m.id === 1 && m.result && !ready) {
    const locale = pickLocale(null, m.result.hostContext?.locale ?? navigator.language);
    installLocale(locale, locale === 'ru' ? { ...study, ...hands } : {});
    document.documentElement.lang = locale;
    ready = true;
    send({ method: 'ui/notifications/initialized', params: {} });
    render();
  } else if (pending && m.id === pending.id) {
    pending.finish(m.result);
  } else if (m.method === 'ui/notifications/tool-result') {
    pending = undefined;
    latest = m.params ?? { isError: true };
    render();
  } else if (m.method === 'ui/resource-teardown') {
    pending = undefined;
    ready = false;
    latest = undefined;
    observer.disconnect();
    root.unmount();
    send({ id: m.id, result: {} });
  }
});
send({ id: 1, method: 'ui/initialize', params: { protocolVersion: '2026-01-26',
  appInfo: { name: 'Mimir Poker', version: '2.0.0' }, appCapabilities: {} } });
