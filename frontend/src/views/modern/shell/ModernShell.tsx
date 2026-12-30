/**
 * The app's frame (docs/specs/MODERN-UI.md): the rail on the left (folds to icons); on the right the global
 * context header (scope phrase, hand count, situation path), the banners and the tab; what the app is doing sits at the foot of the rail. No menu bar. The global filter
 * (ModernFilterProvider) is one per workspace and wraps the bar and every tab, with the comparison
 * and the active saved spots that the shared blocks read through their contexts.
 */
import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import McpReplay from '@/components/hands/McpReplay';
import TagManagerHost from '@/components/marked/TagManager';
import BackendStartNotice from '@/components/shell/BackendStartNotice';
import { ConnectionIndicator } from '@/components/configuration/ConnectionsSection';
import DbRecoveryBanner from '@/components/DbRecoveryBanner';
import { HeaderRowProvider } from '@/components/shell/HeaderRow';
import RebuildBanner from '@/components/RebuildBanner';
import FeedbackHost from '@/components/feedback/FeedbackHost';
import LegacyNotice from '@/components/shell/LegacyNotice';
import NewHandsIndicator from '@/components/shell/NewHandsIndicator';
import { LastRouteTracker } from '@/components/shell/Redirects';
import { SidebarProvider } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { ModernFilterProvider, useModernFilter } from '../filter/FilterContext';
import { ModernCompareProvider } from './CompareControl';
import ContextHeader from './FilterBar';
import ModernRail, { RAIL_OPEN_KEY } from './ModernRail';
import { ModernSavedSpotsProvider } from './SavedSpotsMenu';
import { usePanelLight } from './usePanelLight';
import { usePaneScroll } from './usePaneScroll';

/** The rail's open state, kept across launches. */
function useRailOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(RAIL_OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const change = useCallback((next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(RAIL_OPEN_KEY, next ? '1' : '0');
    } catch {
      // localStorage unavailable: the state lasts for this run
    }
  }, []);
  return [open, change];
}

/** Rail widths: open (a 14 px label beside the icon), folded (the icon alone). */
/** Rail widths (open, folded), and the rail on the window's night rather than on a panel tone. */
const RAIL_STYLE = { '--sidebar-width': '13rem', '--sidebar-width-icon': '3rem', '--sidebar': 'var(--background)' } as CSSProperties;

/**
 * The tab's scroll pane. `relative`: it is the containing block of what a screen positions inside it
 * (the sr-only labels of a long map), so nothing stretches the document past the window. Back /
 * Forward bring its scroll back (usePaneScroll).
 */
function Pane({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { filter } = useModernFilter();
  usePaneScroll(ref, filter);
  usePanelLight(ref);
  return <main ref={ref} className="brand-night relative min-h-0 flex-1 overflow-y-auto p-4">{children}</main>;
}

export default function ModernShell({ children }: { children: ReactNode }) {
  const { activeWorkspaceId } = useWorkspace();
  const [railOpen, setRailOpen] = useRailOpen();

  return (
    <TooltipProvider delayDuration={300}>
      <LastRouteTracker />
      <TagManagerHost />
      <FeedbackHost />
      {!document.documentElement.hasAttribute('data-demo') && <McpReplay key={activeWorkspaceId} />}
      <SidebarProvider open={railOpen} onOpenChange={setRailOpen} style={RAIL_STYLE} className="h-(--app-h) min-h-0 overflow-hidden bg-background">
        <ModernFilterProvider key={activeWorkspaceId} workspaceId={activeWorkspaceId}>
          <ModernCompareProvider>
            <ModernSavedSpotsProvider>
              {/* The rail reads the filter (its player) */}
              <ModernRail />
              <div className="m-2 ml-0 flex min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-border bg-background peer-data-[state=collapsed]:ml-2">
                {/* A page without the filter may fill the header's second row (components/shell/HeaderRow) */}
                <HeaderRowProvider>
                  <ContextHeader aside={<NewHandsIndicator />} />
                  {!document.documentElement.hasAttribute('data-demo') && <ConnectionIndicator />}
                  <BackendStartNotice />
                  <DbRecoveryBanner />
                  <RebuildBanner />
                  <LegacyNotice />
                  <Pane>{children}</Pane>
                </HeaderRowProvider>
              </div>
            </ModernSavedSpotsProvider>
          </ModernCompareProvider>
        </ModernFilterProvider>
      </SidebarProvider>
    </TooltipProvider>
  );
}
