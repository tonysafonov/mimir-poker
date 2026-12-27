/**
 * The Spots path as React state (model: lib/spots/spot-path-state.ts): read from the URL's `?spot=`,
 * so Back / Forward bring it back with the filter (lib/modern/nav-history.ts, FilterContext); kept
 * per workspace for the next arrival (read fresh on every arrival without `?spot=`). A row click
 * pushes a history entry (`select`), an arrow key replaces it (`move`); the root is written as
 * well, so "All hands" stays chosen. A URL another workspace's path is in (the rail's workspace
 * switch keeps the URL) is replaced with this workspace's own. "Use in other tabs" hands a path's
 * steps to the global filter as one pill; `adopt` moves the bar's spot steps into the columns.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Step } from '@/lib/reports/types';
import type { SpotPath } from '@/lib/spots/columns';
import {
  arrivalPath, pathNav, readSpotParam, readStoredPath, samePath, searchWithPath, storePath, takeSpotPath, type PathSource,
} from '@/lib/spots/spot-path-state';
import { useFilterNavigate, useModernFilter } from '../filter/FilterContext';

export interface SpotPathApi {
  path: SpotPath;
  /** Where the shown path came from on this render. */
  source: PathSource;
  /** A row click: the path becomes `next`, as a new history entry. */
  select: (next: SpotPath) => void;
  /** An arrow key: the path becomes `next` on the current history entry. */
  move: (next: SpotPath) => void;
  /** "Use in other tabs": the steps (default: the path's) as the global filter's spot pill. */
  toOtherTabs: (steps?: readonly Step[]) => void;
  /** The bar's spot steps (from the first spot step on) become the path, one step of the user's. */
  adopt: () => void;
}

export function useSpotPath(): SpotPathApi {
  const { filter, workspaceId, setSteps, spotToOtherTabs } = useModernFilter();
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  // adopt: the filter's step and the URL's in one click (FilterContext useFilterNavigate)
  const handOff = useFilterNavigate();
  const param = useMemo(() => readSpotParam(search, workspaceId), [search, workspaceId]);
  // read fresh on each arrival without a path of this workspace's, never memoised for the mount
  const stored = useMemo(() => (param.path ? null : readStoredPath(workspaceId)), [param.path, workspaceId]);
  const { path, source, write } = arrivalPath({ url: param.path, foreign: param.foreign, stored });

  // On arrival without a path of this workspace's: the URL takes the one shown
  const target = write ? searchWithPath(search, path, workspaceId) : null;
  useEffect(() => {
    if (target !== null) navigate({ pathname, search: target, hash }, { replace: true, state });
  }, [target, navigate, pathname, hash, state]);

  // Kept for the next arrival once the URL holds it (the root too)
  useEffect(() => {
    if (source !== 'url') return;
    const before = readStoredPath(workspaceId);
    if (!before || !samePath(before, path)) storePath(workspaceId, path);
  }, [source, path, workspaceId]);

  const go = useCallback((next: SpotPath, kind: 'click' | 'move') => {
    const how = pathNav(path, next, kind);
    if (how === 'none') return;
    navigate({ pathname, search: searchWithPath(search, next, workspaceId), hash }, { replace: how === 'replace', state });
  }, [path, navigate, pathname, search, hash, state, workspaceId]);
  const select = useCallback((next: SpotPath) => go(next, 'click'), [go]);
  const move = useCallback((next: SpotPath) => go(next, 'move'), [go]);
  const toOtherTabs = useCallback((steps?: readonly Step[]) => spotToOtherTabs(steps ?? path.steps), [spotToOtherTabs, path]);
  const adopt = useCallback(() => {
    const taken = takeSpotPath(filter.steps);
    if (!taken) return;
    // the filter's step and the URL's in one click: the new entry takes both (FilterContext)
    setSteps(taken.kept);
    handOff({ pathname, search: searchWithPath(search, taken.moved, workspaceId), hash }, { state });
  }, [filter.steps, setSteps, handOff, pathname, search, hash, state, workspaceId]);

  return { path, source, select, move, toOtherTabs, adopt };
}
