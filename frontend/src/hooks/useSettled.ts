/**
 * A value that follows `value` once `key` has held still for `ms` (the Spots panel's selection: an
 * arrow key held down asks for nothing until it stops). The same key always gives the latest value;
 * a new key keeps the last settled value until the wait ends, with `settled` false meanwhile.
 */
import { useEffect, useRef, useState } from 'react';

export function useSettled<T>(value: T, key: string, ms: number): { value: T; key: string; settled: boolean } {
  const [held, setHeld] = useState<{ key: string; value: T }>(() => ({ key, value }));
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  });
  useEffect(() => {
    if (key === held.key) return undefined;
    const id = setTimeout(() => setHeld({ key, value: latest.current }), ms);
    return () => clearTimeout(id);
  }, [key, held.key, ms]);
  if (held.key === key) return { value, key, settled: true };
  return { value: held.value, key: held.key, settled: false };
}
