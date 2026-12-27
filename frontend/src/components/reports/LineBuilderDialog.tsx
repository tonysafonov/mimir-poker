/**
 * Line builder (Custom Filter): an ordered list of hero / villain actions per street, turned into
 * the matcher notation of a Reports `line` step (lib/lines). Opened from the filter dialog footer
 * ("+ Custom Filter") and by double-clicking a Custom Filter chip. Own layout and look;
 * the action line builder in the custom filter.
 *
 * Against Hand2Note's custom-filter editor:
 *  - Look: our dark theme, not its light modal (Mimir Poker keeps its own design).
 *  - Name: our own extension. Hand2Note shows no Name field in this mode;
 *    ours names the chip and is optional (empty = "Custom Filter").
 *  - Tabs: Actions only. Its Hand Strength tab (a hand-value expression and boards) and General
 *    tab (preflop hand details) are not built here: the line step is matcher notation, which has
 *    no hand-value, board or hole-card terms (backend app/h2n/matcher.py), so they would need a
 *    second step kind; the filter dialog's Hand Strength tab has Cards are known and the preflop
 *    range, and the page's Flop / Turn / River Hand reports filter by hand value.
 *  - Bubble options built: action type, raise kind (First Raise, 3-Bet), position grid, Same
 *    villain, first and last action of the player on the street (matcher `first` / `last`:
 *    Hand2Note's "First player's action on street" / "Last player's action on street"), Position postflop to VPIPed / to active
 *    players (In / Out of Position: matcher ipv / oopv, ipl / oopl) and the action's size in bb
 *    (matcher amt=; not on the line's last bet or raise, whose opportunities the matcher counts
 *    by swapping the action type with no rule for a size: validateLine says so). Not built, with
 *    the reason:
 *    - Reset Position: one click of ours (the grid's own toggles) does the same.
 *    - First / last non-fold action and First raise on street checkboxes and the facing Action
 *      Type select (Raise 1st In, 3Bet, Squeeze, ...): the matcher has `first` / `last` per player
 *      (built) and `fr` / `3b` (offered as the raise kind) but no "non-fold" scope and no squeeze /
 *      facing-type flag.
 *    - The 9 stack-size ranges (stack, effective, ... / pot, / previous villain's bet) and the size
 *      ratios (/ pot, / initial pot on street, / previous villain's bet, / effective stack): the
 *      notation compares the action's own size in bb only (amt=); per-action pots and stacks are
 *      in the decoded sequence, but no notation term reads them (a matcher extension).
 *    - All-in (Any / Yes / No): no all-in flag in the notation (the `allin` step covers the
 *      player's all-in street per hand).
 *    - Color Marker: a Hand2Note display marker for the replayer; we have none.
 *    - Badge: Hand2Note's player badges; Mimir Poker has no badges.
 *    - Player (a specific player or alias per action): the notation's actors are H / V and V1 (one
 *      bound villain), with no player-identity term; the sequence carries the names, but the
 *      matcher would need a new term and every stored line cache a player key.
 *    - Is hero: the same as our Hero / Villain choice of the action (built).
 *    - Reg or fish, Reg-vs-fish action: the reg / fish class is the workspace's current
 *      classification (player_classifications), not something the matcher sees in a hand's
 *      sequence; Hand2Note matches each player's type as it was at the hand's time. A matcher
 *      input per seat and a STAT_VERSION bump for the stored facts.
 *    - Is hero still in hand: no notation term for "the hero has not folded at this action"; the
 *      decoded sequence knows it, the matcher has no flag that reads another seat's state.
 *    - Limp (Any / Yes / No) and Complete (an open call from the small blind): the matcher's
 *      `limp` flag is a limp (Yes) only and the notation has no negated flags, so "No" can't be
 *      written; Complete would be `limp` + pos=SB with the same gap. The line model (LineAction)
 *      carries neither yet.
 *    - Players left in hand (a range at the action): no notation term reads the active player
 *      count; it is in the decoded sequence (a matcher extension).
 *    - Player id (0-5: two actions with one id are one player): our Same villain binds the
 *      villain actions to V1, the notation's only player binding; several numbered villains
 *      (V2, V3, ...) are not in the notation.
 *    - Street Properties (Initial pot, Initial players count, Initial stack size): the pot,
 *      player count and stacks at each street's start are not stored per hand and no notation
 *      term reads them (the filter dialog's street tabs leave them out for the same reason).
 */
import { t } from '@/lib/i18n';
import { tx } from '@/lib/i18n/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Trash2 } from 'lucide-react';
import {
  LINE_MAX_LENGTH, LINE_POSITIONS, LINE_STREETS, STREET_TITLE, actionChipLabel, describeLine, newActionId, raiseKindLabel,
  toDsl, validateLine,
} from '@/lib/lines/dsl';
import { customLineStep, lineOfStep, type LineStep } from '@/lib/lines/step';
import type { LineAction, LineActionType, LineActor, RaiseKind, Relative } from '@/lib/lines/types';
import type { Pos, Street } from '@/lib/reports/types';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Chip } from '@/components/ui/chip';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

const TYPES: { a: LineActionType; verb: string }[] = [
  { a: 'raise', verb: t('Raises') },
  { a: 'call', verb: t('Calls') },
  { a: 'fold', verb: t('Folds') },
  { a: 'bet', verb: t('Bets') },
  { a: 'check', verb: t('Checks') },
];
const ACTORS: { who: LineActor; title: string }[] = [
  { who: 'hero', title: t('Hero') },
  { who: 'villain', title: t('Villain') },
];
const STREET_TEXT: Record<Street, string> = {
  preflop: 'text-foreground',
  flop: 'text-street-flop',
  turn: 'text-street-turn',
  river: 'text-street-river',
};

/** Order of the actions: by street, keeping the order inside a street. */
function byStreet(actions: LineAction[]): LineAction[] {
  return LINE_STREETS.flatMap((s) => actions.filter((a) => a.street === s));
}

/** Move action `id` to `street`, before `beforeId` (null = end of the lane). */
function moveTo(actions: LineAction[], id: string, street: Street, beforeId: string | null): LineAction[] {
  const moving = actions.find((a) => a.id === id);
  if (!moving || id === beforeId) return actions;
  const rest = actions.filter((a) => a.id !== id);
  const moved: LineAction = { ...moving, street };
  if (street === 'preflop' && moved.a === 'bet') moved.a = 'raise';
  const at = beforeId ? rest.findIndex((a) => a.id === beforeId) : -1;
  if (at >= 0) rest.splice(at, 0, moved);
  else {
    const lane = rest.filter((a) => a.street === street);
    const last = lane.length ? rest.indexOf(lane[lane.length - 1]) : -1;
    rest.splice(last >= 0 ? last + 1 : rest.length, 0, moved);
  }
  return byStreet(rest);
}

/** Swap with the neighbour on the same street (-1 left, +1 right). */
function shift(actions: LineAction[], id: string, dir: -1 | 1): LineAction[] {
  const a = actions.find((x) => x.id === id);
  if (!a) return actions;
  const lane = actions.filter((x) => x.street === a.street);
  const i = lane.indexOf(a);
  const j = i + dir;
  if (j < 0 || j >= lane.length) return actions;
  const swapped = [...lane];
  [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
  return LINE_STREETS.flatMap((s) => (s === a.street ? swapped : actions.filter((x) => x.street === s)));
}

/** Any / IP / OOP for one of Hand2Note's two "Position postflop to ..." selects. */
function RelativeToggle({ label, value, onChange }: { label: string; value: Relative | undefined; onChange: (v: Relative | undefined) => void }) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={label}
      value={value ?? 'any'}
      onValueChange={(v) => v && onChange(v === 'any' ? undefined : (v as Relative))}
    >
      <ToggleGroupItem value="any">{t('Any')}</ToggleGroupItem>
      <ToggleGroupItem value="ip">{t('In Position')}</ToggleGroupItem>
      <ToggleGroupItem value="oop">{t('Out of Position')}</ToggleGroupItem>
    </ToggleGroup>
  );
}

function sizeNum(s: string): number | null {
  const n = Number(s.trim());
  return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** From / To of the action's size in bb; an empty pair removes the condition. */
function SizeInputs({ size, onChange }: { size: LineAction['size']; onChange: (size: LineAction['size']) => void }) {
  const [lo, setLo] = useState(size && size.lo > 0 ? String(size.lo) : '');
  const [hi, setHi] = useState(size?.hi != null ? String(size.hi) : '');
  const commit = (l: string, h: string) => {
    let a = sizeNum(l);
    let b = sizeNum(h);
    if (a != null && b != null && a > b) [a, b] = [b, a];
    onChange(a == null && b == null ? undefined : { lo: a ?? 0, hi: b });
  };
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={0} inputMode="decimal" aria-label={t('Size from, bb')} placeholder={t('From')} className="h-8 w-20" value={lo}
        onChange={(e) => { setLo(e.target.value); commit(e.target.value, hi); }} />
      <span className="text-muted-foreground" aria-hidden>-</span>
      <Input type="number" min={0} inputMode="decimal" aria-label={t('Size to, bb')} placeholder={t('To')} className="h-8 w-20" value={hi}
        onChange={(e) => { setHi(e.target.value); commit(lo, e.target.value); }} />
      <span className="text-xs text-subtle-foreground">{t('bb (a raise: the raise-to amount)')}</span>
    </div>
  );
}

function Options({ action, index, laneSize, onChange, onMove, onRemove }: {
  action: LineAction;
  index: number;
  laneSize: number;
  onChange: (patch: Partial<LineAction>) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const sameId = useId();
  const lastId = useId();
  const firstId = useId();
  const pre = action.street === 'preflop';
  const kinds: RaiseKind[] = pre ? ['any', 'open', '3bet'] : ['any', 'open'];
  return (
    <div className="flex flex-col gap-3 rounded-card border border-border-subtle bg-surface-sunken p-3" role="group" aria-label={t('Selected action')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {STREET_TITLE[action.street]}: {actionChipLabel(action)}
        </span>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Move left')} disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowLeft aria-hidden />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Move right')} disabled={index >= laneSize - 1} onClick={() => onMove(1)}>
            <ArrowRight aria-hidden />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Remove action')} onClick={onRemove}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-[7rem_1fr] items-center gap-x-3 gap-y-2.5">
        <span className="text-xs text-muted-foreground">{t('Action')}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label={t('Action type')}
          value={action.a}
          onValueChange={(v) => v && onChange({ a: v as LineActionType })}
        >
          {TYPES.map((ty) => (
            <ToggleGroupItem key={ty.a} value={ty.a} disabled={pre && ty.a === 'bet'}>{ty.verb}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        {action.a === 'raise' && (
          <>
            <span className="text-xs text-muted-foreground">{t('Raise')}</span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              aria-label={t('Raise kind')}
              value={action.raise && kinds.includes(action.raise) ? action.raise : 'any'}
              onValueChange={(v) => v && onChange({ raise: v === 'any' ? undefined : (v as RaiseKind) })}
            >
              {kinds.map((k) => (
                <ToggleGroupItem key={k} value={k}>{k === 'any' ? t('Any') : raiseKindLabel(k, action.street)}</ToggleGroupItem>
              ))}
            </ToggleGroup>
            <span aria-hidden />
            <p className="text-xs text-subtle-foreground">
              {t('First Raise is the first raise of the street (isolation raises included). 3-Bet is the second preflop raise.')}
            </p>
          </>
        )}
        <span className="text-xs text-muted-foreground">{t('Position')}</span>
        <div className="flex items-center gap-2">
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            aria-label={action.who === 'hero' ? t('Hero position (none = any)') : t('Villain position (none = any)')}
            value={action.pos ?? []}
            onValueChange={(v) => onChange({ pos: v.length ? (v as Pos[]) : undefined })}
          >
            {LINE_POSITIONS.map((p) => (
              <ToggleGroupItem key={p} value={p} disabled={pre && action.a === 'check' && p !== 'BB'}>{p}</ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span className="text-xs text-subtle-foreground">{action.pos?.length ? '' : t('Any')}</span>
        </div>
        {action.who === 'villain' && (
          <>
            <label htmlFor={sameId} className="text-xs text-muted-foreground">{t('Same villain')}</label>
            <div className="flex items-center gap-2">
              <Switch id={sameId} checked={action.same !== false} onCheckedChange={(c) => onChange({ same: c })} />
              <span className="text-xs text-subtle-foreground">
                {action.same !== false ? t('The one villain of this line') : t('Any other player')}
              </span>
            </div>
          </>
        )}
        <span className="text-xs text-muted-foreground">{t('To VPIPed players')}</span>
        <RelativeToggle label={t('Position postflop to VPIPed players')} value={action.vsVpip} onChange={(v) => onChange({ vsVpip: v })} />
        <span className="text-xs text-muted-foreground">{t('To active players')}</span>
        <RelativeToggle label={t('Position postflop to active players')} value={action.vsActive} onChange={(v) => onChange({ vsActive: v })} />
        {(action.a === 'call' || action.a === 'bet' || action.a === 'raise') && (
          <>
            <span className="text-xs text-muted-foreground">{t('Size')}</span>
            <SizeInputs key={action.id} size={action.size} onChange={(size) => onChange({ size })} />
          </>
        )}
        <span aria-hidden />
        <label htmlFor={firstId} className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <Checkbox id={firstId} checked={action.first === true} onCheckedChange={(c) => onChange({ first: c === true || undefined })} />
          {t('First action of this player on this street')}
        </label>
        <span aria-hidden />
        <label htmlFor={lastId} className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <Checkbox id={lastId} checked={action.last === true} onCheckedChange={(c) => onChange({ last: c === true || undefined })} />
          {t('Last action of this player on this street')}
        </label>
      </div>
    </div>
  );
}

function BuilderForm({ initial, onCancel, onOk }: { initial: LineStep | null; onCancel: () => void; onOk: (step: LineStep) => void }) {
  const start = initial ? lineOfStep(initial) : null;
  const [name, setName] = useState(initial?.name ?? '');
  const [actions, setActions] = useState<LineAction[]>(() => byStreet(start?.actions ?? []));
  const [lane, setLane] = useState<Street>(() => start?.actions[0]?.street ?? 'preflop');
  const [selected, setSelected] = useState<string | null>(null);
  const [showDsl, setShowDsl] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const nameId = useId();
  const chipRefs = useRef(new Map<string, HTMLElement>());
  const refocus = useRef<string | null>(null);
  // After a keyboard reorder React moves the chip's node: give its button the focus back
  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    chipRefs.current.get(id)?.querySelector('button')?.focus();
  }, [actions]);

  const check = useMemo(() => validateLine({ actions }), [actions]);
  const summary = describeLine(check.line);
  const dsl = toDsl(check.line);
  const errors = actions.length ? check.errors : [];
  const tooLong = dsl.length > LINE_MAX_LENGTH;
  const sel = actions.find((a) => a.id === selected) ?? null;
  const selLane = sel ? actions.filter((a) => a.street === sel.street) : [];

  const add = (who: LineActor, a: LineActionType) => {
    const act: LineAction = { id: newActionId(), street: lane, who, a };
    if (who === 'villain') act.same = true;
    if (lane === 'preflop' && a === 'check') act.pos = ['BB'];
    setActions((xs) => byStreet([...xs, act]));
    setSelected(act.id);
  };
  const patch = (id: string, p: Partial<LineAction>) =>
    setActions((xs) => xs.map((x) => {
      if (x.id !== id) return x;
      const next = { ...x, ...p };
      if (next.a !== 'raise') delete next.raise;
      if (next.street === 'preflop' && next.a === 'check') next.pos = ['BB'];
      return next;
    }));
  const remove = (id: string) => {
    setActions((xs) => xs.filter((x) => x.id !== id));
    setSelected((s) => (s === id ? null : s));
  };
  const select = (a: LineAction) => {
    setSelected(a.id);
    setLane(a.street);
  };
  const drop = (street: Street, beforeId: string | null) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragId) setActions((xs) => moveTo(xs, dragId, street, beforeId));
    setDragId(null);
    setLane(street);
  };

  return (
    <>
      <div className="flex flex-col gap-block">
        {/* Own extension: Hand2Note's Reports custom filter has no Name field (see the header) */}
        <div className="flex items-center gap-3">
          <label htmlFor={nameId} className="w-16 shrink-0 text-xs text-muted-foreground">{t('Name')}</label>
          <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} placeholder={summary || t('Optional')} className="h-control" />
        </div>

        {initial && !start && (
          <p className="text-xs text-subtle-foreground">
            {tx('This line cannot be shown in the builder (notation: {code}). OK replaces it.', { code: <code className="font-mono">{initial.dsl}</code> })}
          </p>
        )}

        <div className="flex flex-col gap-1.5" role="group" aria-label={t('Streets')}>
          {LINE_STREETS.map((street) => {
            const acts = actions.filter((a) => a.street === street);
            const current = lane === street;
            return (
              <div
                key={street}
                className={cn(
                  'flex min-h-10 items-center gap-2 rounded-control border px-2 py-1.5',
                  current ? 'border-primary bg-overlay-hover' : 'border-border-subtle',
                )}
                onDragOver={(e) => { if (dragId) e.preventDefault(); }}
                onDrop={drop(street, null)}
              >
                <button
                  type="button"
                  aria-pressed={current}
                  aria-label={t('Add actions to {street}', { street: STREET_TITLE[street] })}
                  onClick={() => setLane(street)}
                  className={cn(
                    'w-16 shrink-0 self-stretch rounded-control text-left text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    STREET_TEXT[street],
                  )}
                >
                  {STREET_TITLE[street]}
                </button>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  {acts.length === 0 && <span className="text-xs text-subtle-foreground">{current ? t('Add actions below') : t('Any')}</span>}
                  {acts.map((a, i) => {
                    const label = actionChipLabel(a);
                    const on = a.id === selected;
                    return (
                      <Chip
                        key={a.id}
                        ref={(el: HTMLElement | null) => {
                          if (el) chipRefs.current.set(a.id, el);
                          else chipRefs.current.delete(a.id);
                        }}
                        tone={a.who === 'hero' ? 'accent' : 'neutral'}
                        className={cn('cursor-grab', on && 'ring-2 ring-primary', dragId === a.id && 'opacity-60')}
                        draggable
                        onDragStart={(e) => { setDragId(a.id); e.dataTransfer.effectAllowed = 'move'; }}
                        onDragEnd={() => setDragId(null)}
                        onDragOver={(e) => { if (dragId) e.preventDefault(); }}
                        onDrop={drop(street, a.id)}
                        onKeyDown={(e) => {
                          if (!e.altKey) return;
                          if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); refocus.current = a.id; setActions((xs) => shift(xs, a.id, -1)); }
                          if (e.key === 'ArrowRight' && i < acts.length - 1) { e.preventDefault(); refocus.current = a.id; setActions((xs) => shift(xs, a.id, 1)); }
                        }}
                        title={t('Alt + arrow keys or drag to reorder')}
                        onClick={() => select(a)}
                        onRemove={() => remove(a.id)}
                        removeLabel={t('Remove {name}', { name: label })}
                      >
                        {label}
                        {on && <span className="sr-only"> {t('(selected)')}</span>}
                      </Chip>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t('Add to {street}', { street: STREET_TITLE[lane] })}</span>
          <div className="grid grid-cols-[4rem_repeat(5,minmax(0,1fr))] items-center gap-1.5">
            {ACTORS.map((who) => (
              <div key={who.who} className="contents">
                <span className="text-xs text-muted-foreground">{who.title}</span>
                {TYPES.map((ty) => (
                  <Button
                    key={ty.a}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`${who.title} ${ty.verb}`}
                    disabled={lane === 'preflop' && ty.a === 'bet'}
                    onClick={() => add(who.who, ty.a)}
                  >
                    {ty.verb}
                  </Button>
                ))}
              </div>
            ))}
          </div>
        </div>

        {sel && (
          <Options
            key={sel.id}
            action={sel}
            index={selLane.indexOf(sel)}
            laneSize={selLane.length}
            onChange={(p) => patch(sel.id, p)}
            onMove={(dir) => setActions((xs) => shift(xs, sel.id, dir))}
            onRemove={() => remove(sel.id)}
          />
        )}

        {(errors.length > 0 || tooLong) && (
          <ul role="alert" className="flex flex-col gap-0.5 text-xs text-destructive">
            {errors.map((e) => <li key={e}>{e}</li>)}
            {tooLong && <li>{t('The line is too long.')}</li>}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1 border-t border-border-subtle pt-3">
        <p className="text-sm" aria-live="polite">
          {summary || <span className="text-subtle-foreground">{t('No actions yet: pick a street, then add actions.')}</span>}
        </p>
        {dsl && (
          <div className="flex flex-col gap-1">
            <button
              type="button"
              aria-expanded={showDsl}
              onClick={() => setShowDsl((v) => !v)}
              className="w-fit rounded-control text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showDsl ? t('Hide notation') : t('Show notation')}
            </button>
            {showDsl && <code className="font-mono text-xs break-all text-muted-foreground">{dsl}</code>}
          </div>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{t('Cancel')}</Button>
        <Button
          type="button"
          disabled={!actions.length || errors.length > 0 || tooLong}
          onClick={() => {
            const step = customLineStep({ actions }, name);
            if (step) onOk(step);
          }}
        >
          {t('OK')}
        </Button>
      </DialogFooter>
    </>
  );
}

export default function LineBuilderDialog({ open, onOpenChange, initial, onOk }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The line step being edited; null = a new line. */
  initial: LineStep | null;
  onOk: (step: LineStep) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(var(--app-h)-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Custom Filter')}</DialogTitle>
          <DialogDescription>
            {t('Actions on each street in order. Between two listed actions, other players may only fold or check.')}
          </DialogDescription>
        </DialogHeader>
        <BuilderForm
          initial={initial}
          onCancel={() => onOpenChange(false)}
          onOk={(step) => {
            onOk(step);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
