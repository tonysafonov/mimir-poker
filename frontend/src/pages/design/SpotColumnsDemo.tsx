/**
 * /design/spot-columns: the Spots columns on made-up trees (spot-columns-demo.ts). Drag the width to
 * see columns fold into the path line and the one-column layout under 900 px; turn on the
 * comparison or failing streets; the Levels gear sits on the Matchup column (shown on hover).
 * Keyboard: click a column, then ↑ ↓ → ← Enter ⌫ and type a letter.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { LevelsGear } from '@/components/spots/columns/LevelsGear';
import { SpotColumnStrip } from '@/components/spots/columns/SpotColumnStrip';
import type { SpotDim, SpotView } from '@/lib/focus/types';
import { grouped } from '@/lib/format';
import { buildColumns, ROOT_PATH, type SpotPath } from '@/lib/spots/columns';
import { SINGLE_COLUMN_BELOW_PX } from '@/lib/spots/column-strip';
import { pathNav } from '@/lib/spots/spot-path-state';
import { DEFAULT_TREE_DIMS } from '@/lib/spots/tree';
import { DEMO_POT_TREE, DEMO_START_TREE, demoCompare, demoStreet } from './spot-columns-demo';

const START_PATH: SpotPath = {
  branch: 'pot',
  steps: [{ k: 'pot', v: ['single_raised'], role: 'raiser', place: 'ip', players: 'heads_up', opp: ['BB'] }, { k: 'pos', v: ['BTN'] }, { k: 'sline', street: 'flop', v: ['xB*'] }],
};

export default function SpotColumnsDemo() {
  const [path, setPath] = useState<SpotPath>(START_PATH);
  const [width, setWidth] = useState(1400);
  const [compare, setCompare] = useState(false);
  const [fail, setFail] = useState(false);
  const [picked, setPicked] = useState<Partial<Record<SpotView, SpotDim[]>>>({});
  const [log, setLog] = useState<string[]>([]);

  const model = useMemo(() => buildColumns({
    path,
    pot: { data: DEMO_POT_TREE },
    start: { data: DEMO_START_TREE },
    street: (under) => demoStreet(under, fail),
  }), [path, fail]);

  const view: SpotView = path.branch === 'start' ? 'start' : 'pot';
  const dims = picked[view] ?? DEFAULT_TREE_DIMS[view].cash;

  const onSelect = (next: SpotPath, how: 'click' | 'move') => {
    const nav = pathNav(path, next, how);
    setLog((l) => [`${nav} · ${how} · ${next.steps.length} steps`, ...l].slice(0, 6));
    setPath(next);
  };

  return (
    <div className="flex flex-col gap-block p-gutter">
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="text-lg">Spots columns</h1>
        <Link className="text-sm text-primary underline-offset-4 hover:underline" to="/design">Back to the gallery</Link>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Made-up trees: BTN vs BB in a single-raised pot has its flop and the turn after x·B·c; other streets stay loading (or fail).
        Click a column, then use the arrows, Enter, Backspace, or type a letter. The Levels gear shows on the Matchup column on hover (the made-up trees don't change with it).
      </p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">Width {grouped(width)} px</span>
          <Slider className="w-64" min={600} max={1800} step={20} value={[width]} onValueChange={([v]) => setWidth(v)} />
        </label>
        <label className="flex items-center gap-2"><Switch checked={compare} onCheckedChange={setCompare} /> Compare</label>
        <label className="flex items-center gap-2"><Switch checked={fail} onCheckedChange={setFail} /> Unread streets fail</label>
        <Button variant="outline" size="sm" onClick={() => setPath(ROOT_PATH)}>Root</Button>
        <Button variant="outline" size="sm" onClick={() => setPath(START_PATH)}>Flop x·B</Button>
        <span className="text-xs text-subtle-foreground">under {grouped(SINGLE_COLUMN_BELOW_PX)} px: one column</span>
      </div>
      <div style={{ width, height: '40vh' }} className="max-w-full">
        <SpotColumnStrip
          model={model}
          onSelect={onSelect}
          compareOf={compare ? demoCompare : null}
          className="h-full"
          controls={(column) => column.kind === 'matchup'
            ? (
              <LevelsGear
                view={view}
                session="cash"
                dims={dims}
                custom={picked[view] !== undefined}
                onChange={(d) => setPicked((p) => ({ ...p, [view]: d }))}
                onReset={() => setPicked((p) => ({ ...p, [view]: undefined }))}
              />
            )
            : null}
          onRetry={(column) => setLog((l) => [`retry · ${column.place} · ${column.what}`, ...l].slice(0, 6))}
          renderSplit={(column) => <span className="text-subtle-foreground">{column.split?.type}</span>}
        />
      </div>
      <div className="grid gap-1 text-xs text-muted-foreground md:grid-cols-2">
        <div>
          <div className="text-label text-subtle-foreground">Selection</div>
          <div className="font-mono">{model.selection.item?.label ?? '(none)'} · {model.cut ? `cut: ${model.cut.missing} → ${model.cut.shown}` : 'not cut'}</div>
          <div className="font-mono break-all">{JSON.stringify(path.steps)}</div>
        </div>
        <div>
          <div className="text-label text-subtle-foreground">History (newest first)</div>
          {log.map((line, i) => <div key={i} className="font-mono">{line}</div>)}
        </div>
      </div>
    </div>
  );
}
