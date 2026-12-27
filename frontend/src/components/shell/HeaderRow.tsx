/**
 * The frame header's second row for a screen the filter doesn't apply to (docs/specs/MODERN-UI.md
 * "The frame"). The frame renders `HeaderRowOutlet` under row 1; a page that wants the row renders
 * `<HeaderRow>…</HeaderRow>` anywhere in its tree and its children are portalled there, so the page
 * keeps their state. Without a claim the outlet renders nothing (Databases: row 1 only). Screens the
 * filter applies to keep their own row 2 (the situation) and never show this one.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface HeaderRowSlot {
  target: HTMLElement | null;
  setTarget: (el: HTMLElement | null) => void;
  claims: number;
  claim: () => () => void;
}

const SlotContext = createContext<HeaderRowSlot | null>(null);

export function HeaderRowProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const value = useMemo<HeaderRowSlot>(() => ({ target, setTarget, claims, claim }), [target, claims, claim]);
  return <SlotContext.Provider value={value}>{children}</SlotContext.Provider>;
}

/** Where a page's row lands: the header's 32 px second row, shown only while a page claims it. */
export function HeaderRowOutlet() {
  const slot = useContext(SlotContext);
  const claims = slot?.claims ?? 0;
  const setTarget = slot?.setTarget;
  if (!setTarget || claims === 0) return null;
  return <div ref={setTarget} className="flex h-8 min-w-0 items-center gap-1 border-t border-border-subtle px-3 text-sm" />;
}

/** A page's content for the header's second row. Outside the frame (no provider) it renders nothing. */
export function HeaderRow({ children }: { children: ReactNode }) {
  const slot = useContext(SlotContext);
  const claim = slot?.claim;
  useLayoutEffect(() => claim?.(), [claim]);
  if (!slot?.target) return null;
  return createPortal(children, slot.target);
}
