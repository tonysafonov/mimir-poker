import { useCallback, useEffect, useRef, type PointerEvent } from 'react';

/** Largest tilt, in degrees. */
const MAX_TILT = 6;

/**
 * Tilts the player card toward the pointer: writes --rx / --ry / --px / --py / --lit straight onto
 * the element, once a frame, so a move never re-renders React. Off under reduced motion.
 */
export function useCardTilt<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const frame = useRef(0);
  const reduced = useRef(false);

  const onPointerMove = useCallback((e: PointerEvent<T>) => {
    const el = ref.current;
    if (!el || reduced.current || e.pointerType === 'touch') return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const box = el.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      const y = Math.min(1, Math.max(0, (clientY - box.top) / box.height));
      el.dataset.live = '';
      el.style.setProperty('--ry', `${(x - 0.5) * 2 * MAX_TILT}deg`);
      el.style.setProperty('--rx', `${(0.5 - y) * 2 * MAX_TILT}deg`);
      el.style.setProperty('--px', `${x * 100}%`);
      el.style.setProperty('--py', `${y * 100}%`);
      el.style.setProperty('--lit', '1');
    });
  }, []);

  const onPointerLeave = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    cancelAnimationFrame(frame.current);
    delete el.dataset.live;
    for (const v of ['--rx', '--ry', '--px', '--py', '--lit']) el.style.removeProperty(v);
  }, []);

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      reduced.current = motion.matches;
      if (motion.matches) onPointerLeave();
    };
    sync();
    motion.addEventListener('change', sync);
    window.addEventListener('blur', onPointerLeave);
    return () => {
      cancelAnimationFrame(frame.current);
      motion.removeEventListener('change', sync);
      window.removeEventListener('blur', onPointerLeave);
    };
  }, [onPointerLeave]);

  return { ref, onPointerMove, onPointerLeave };
}
