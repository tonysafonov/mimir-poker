import { useEffect } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { LAST_ROUTE_KEY, legacyRedirect, type LegacyPath } from '@/lib/routes';
import { MODERN_TABS, resolveModernRoute } from '@/lib/screens';

/** Sends an old URL to its new home, keeping params, query and hash. */
export function LegacyRedirect({ from }: { from: LegacyPath }) {
  const params = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={legacyRedirect(from, params, search, hash)} replace />;
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // localStorage unavailable
  }
}

/** `/` opens the tab the user was on last time (Home the first time). */
export function HomeRedirect() {
  return <Navigate to={resolveModernRoute(readStored(LAST_ROUTE_KEY))} replace />;
}

/** Remembers the current tab so `/` can return to it. Renders nothing. */
export function LastRouteTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    const tab = MODERN_TABS.find((t) => t.path === pathname);
    if (tab) store(LAST_ROUTE_KEY, tab.path);
  }, [pathname]);
  return null;
}
