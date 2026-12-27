/**
 * Back / Forward bring back where the pane was scrolled (docs/specs/MODERN-UI.md "The frame"): the
 * pane's scroll is remembered per history entry (the router's location key, the entries of
 * lib/modern/nav-history.ts), and a Back or Forward to an entry scrolls the pane there again once
 * the screen has drawn enough to reach it (a deep spot map draws after its data comes). The user's
 * own scroll, a wheel or a key, stops the restore. A new step keeps the pane where it is.
 *
 * A filter step redraws the screen on the old entry before the router moves to the new one, and the
 * shorter screen clamps the pane's scroll: from a filter change on, the entry's scroll is frozen
 * until the user's own input (wheel, key, pointer, touch), so the clamp never overwrites it.
 * Not checked against Hand2Note: chosen (Hand2Note has no Back).
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { rememberScroll, scrollReached } from '@/lib/modern/nav-history';

/** Each entry's scroll, for this window's run. */
const positions = new Map<string, number>();

/** How long a restore waits for the screen to grow tall enough. */
const RESTORE_MS = 4000;

const USER_INPUT = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

/** `content`: what the screen draws from (the filter); a change freezes the entry's scroll. */
export function usePaneScroll(pane: RefObject<HTMLElement | null>, content: unknown) {
  const { key } = useLocation();
  const action = useNavigationType();
  const at = useRef(key);
  const frozen = useRef<string | null>(null);

  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const onScroll = () => {
      if (frozen.current !== at.current) rememberScroll(positions, at.current, el.scrollTop);
    };
    const onInput = () => { frozen.current = null; };
    el.addEventListener('scroll', onScroll, { passive: true });
    USER_INPUT.forEach((e) => el.addEventListener(e, onInput, { passive: true }));
    return () => {
      el.removeEventListener('scroll', onScroll);
      USER_INPUT.forEach((e) => el.removeEventListener(e, onInput));
    };
  }, [pane]);

  useLayoutEffect(() => {
    at.current = key;
    const el = pane.current;
    const target = positions.get(key);
    if (!el || action !== 'POP' || target === undefined) return;
    const until = performance.now() + RESTORE_MS;
    let frame = 0;
    let stopped = false;
    const stop = () => { stopped = true; };
    const step = () => {
      if (stopped) return;
      el.scrollTop = target;
      if (scrollReached(el.scrollTop, target) || performance.now() > until) return;
      frame = requestAnimationFrame(step);
    };
    USER_INPUT.forEach((e) => el.addEventListener(e, stop, { passive: true }));
    step();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      USER_INPUT.forEach((e) => el.removeEventListener(e, stop));
    };
  }, [key, action, pane]);

  // after the key's effect, so a Back's restored filter freezes the entry it lands on
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    frozen.current = at.current;
  }, [content]);
}
