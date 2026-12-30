import { useEffect, type RefObject } from 'react';
import { panelLight } from '@/lib/modern/panel-light';

/** One light source for adjacent panels. Read geometry before writing any styles. */
export function usePanelLight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let point: { x: number; y: number } | null = null;
    let frame = 0;
    let lit = new Set<HTMLElement>();

    function clear(panel: HTMLElement) {
      // Leave the last pool position in place as opacity fades to zero.
      for (const key of ['--light-x', '--light-y', '--pool-power']) panel.style.removeProperty(key);
    }

    function paint() {
      frame = 0;
      const cursor = point;
      if (!root || !cursor) return;
      const zoom = root.getBoundingClientRect().width / root.offsetWidth;
      if (!zoom) return;
      const next = new Set<HTMLElement>();
      const panels = root.querySelectorAll<HTMLElement>('.brand-panel:not(.brand-quiet)');
      const lights = Array.from(panels, panel => {
        const rect = panel.getBoundingClientRect();
        return panelLight((cursor.x - rect.left) / zoom, (cursor.y - rect.top) / zoom, rect.width / zoom, rect.height / zoom);
      });
      panels.forEach((panel, i) => {
        const light = lights[i];
        if (!light) return;
        next.add(panel);
        panel.style.setProperty('--light-x', light.x + 'px');
        panel.style.setProperty('--light-y', light.y + 'px');
        panel.style.setProperty('--pool-x', light.poolX + 'px');
        panel.style.setProperty('--pool-power', light.power.toFixed(3));
      });
      for (const panel of lit) if (!next.has(panel)) clear(panel);
      lit = next;
    }

    function schedule() {
      if (point && !frame) frame = requestAnimationFrame(paint);
    }
    function move(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || !motion.matches) return;
      point = { x: event.clientX, y: event.clientY };
      schedule();
    }
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      point = null;
      lit.forEach(clear);
      lit.clear();
    }
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerleave', stop);
    root.addEventListener('scroll', schedule, true);
    window.addEventListener('blur', stop);
    motion.addEventListener('change', stop);
    return () => {
      stop();
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerleave', stop);
      root.removeEventListener('scroll', schedule, true);
      window.removeEventListener('blur', stop);
      motion.removeEventListener('change', stop);
    };
  }, [ref]);
}
