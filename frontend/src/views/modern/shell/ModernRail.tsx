/**
 * The rail (redesign trial A, inset layout): a sidebar on the window's night that folds to icons
 * (shadcn Sidebar, `variant="inset"`, `collapsible="icon"`); the screen sits beside it in a framed
 * panel. Top: the reported player under the mark (RailPlayer). Then the tabs in their groups
 * (lib/screens.ts MODERN_TABS) with 14 px labels (folded: icons with the label in a tooltip), and
 * Import, Databases, Settings right under them. The foot: what the app is doing (RailStatus, in
 * place of a status bar), the feedback panel (RailFeedback), the database picker and the version.
 * The fold button is the header's first control (⌘B). The open state is kept in localStorage
 * (`RAIL_OPEN_KEY`). No menu bar. The legacy Extras open by URL.
 */
import type { ComponentType, PointerEvent } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ChartLine, ChevronsUpDown, Crosshair, Database, FolderUp, History, House, LayoutGrid, Plus, Settings, Settings2, Split, Spade, Users, Wallet,
  type LucideProps,
} from 'lucide-react';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
  SidebarRail, SidebarSeparator,
} from '@/components/ui/sidebar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { WorkspaceItems } from '@/components/WorkspaceSwitcher';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { count } from '@/lib/format';
import RailStatus, { RailVersion } from '@/components/shell/RailStatus';
import RailFeedback from '@/components/shell/RailFeedback';
import { useImport } from '@/contexts/ImportContext';
import { BUSY_TITLE } from '@/lib/import-ui';
import { hashDialogState } from '@/lib/hash-dialog';
import { FOCUS_PATH, PRACTICE_PATH, SPOT_REVIEW_PATH, modernRailSections, type ModernTab, type ModernTabId } from '@/lib/screens';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import RailPlayer from './RailPlayer';

/** localStorage key of the rail's open state ("1" open, "0" folded); absent = open. */
export const RAIL_OPEN_KEY = 'ohm.rail.open';

const ICONS: Record<ModernTabId, ComponentType<LucideProps>> = {
  home: House,
  focus: Crosshair,
  review: History,
  spots: Split,
  hands: Spade,
  results: ChartLine,
  money: Wallet,
  stats: LayoutGrid,
  opponents: Users,
};

// Only the hovered control repaints. Percentages also work at non-default UI zoom.
function lightControl(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLElement>('[data-sidebar="menu-button"], .brand-feedback');
  if (!control || !event.currentTarget.contains(control)) return;
  const rect = control.getBoundingClientRect();
  control.style.setProperty('--rail-x', ((event.clientX - rect.left) / rect.width) * 100 + '%');
  control.style.setProperty('--rail-y', ((event.clientY - rect.top) / rect.height) * 100 + '%');
}

const railLight = { onPointerMove: lightControl, 'data-rail-light': '' };

const BUTTON = 'text-muted-foreground hover:text-foreground data-[active=true]:font-normal data-[active=true]:text-foreground [&[data-active=true]>svg]:text-primary';

function RailLink({ to, label, icon: Icon, active }: { to: string; label: string; icon: ComponentType<LucideProps>; active: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label} className={BUTTON}>
        <NavLink to={to} aria-current={active ? 'page' : undefined}>
          <Icon aria-hidden />
          <span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The foot of the rail: the active database (a workspace in the code) with its hands. With
 * several, a click lists them to switch; with one, it is a plain link to Data (nothing to pick,
 * so no chevron). Folded: the database icon.
 */
function RailWorkspace() {
  const { activeWorkspace, workspaces } = useWorkspace();
  const location = useLocation();
  const name = activeWorkspace?.name ?? t('Select database');
  const label = (
    <>
      <Database aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-foreground">{name}</span>
        {activeWorkspace && <span className="text-subtle-foreground"> · {count(activeWorkspace.hand_count)}</span>}
      </span>
    </>
  );
  if (workspaces.length <= 1) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton asChild tooltip={name} className={BUTTON}>
            <NavLink to="/databases" aria-label={t('Database: {name}', { name })}>{label}</NavLink>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton tooltip={name} aria-label={t('Database: {name}', { name })} className={cn(BUTTON, 'data-[state=open]:bg-sidebar-accent')}>
              {label}
              <ChevronsUpDown className="size-3.5! text-subtle-foreground" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-60">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t('Databases')}</DropdownMenuLabel>
            <WorkspaceItems />
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <NavLink to="/databases#new" state={hashDialogState(location, null)} className="flex items-center gap-2">
                <Plus className="size-3.5" aria-hidden />
                <span>{t('New database…')}</span>
              </NavLink>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <NavLink to="/databases" className="flex items-center gap-2">
                <Settings2 className="size-3.5" aria-hidden />
                <span>{t('Manage databases…')}</span>
              </NavLink>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export default function ModernRail() {
  const { pathname } = useLocation();
  const { phase, setShowImportOverlay } = useImport();
  const on = (path: string) => pathname === path || pathname.startsWith(path + '/');
  // Spot Review opens from Focus and has no rail item of its own
  const lit = (tab: ModernTab) => on(tab.path) || (tab.path === FOCUS_PATH && (on(SPOT_REVIEW_PATH) || on(PRACTICE_PATH)));

  return (
    <Sidebar variant="inset" collapsible="icon" aria-label={t('Main')}>
      <SidebarHeader {...railLight} className="pb-1">
        <RailPlayer />
      </SidebarHeader>

      <SidebarContent {...railLight} className="gap-0">
        {modernRailSections().map(({ label, tabs }) => (
          <SidebarGroup key={tabs[0].id} className="py-1">
            {label && (
              <>
                <SidebarSeparator className="mx-0 mb-1 hidden group-data-[collapsible=icon]:block" />
                <SidebarGroupLabel className="h-7 text-xs font-medium text-subtle-foreground">{label}</SidebarGroupLabel>
              </>
            )}
            <SidebarMenu className="gap-0.5">
              {tabs.map((tab) => (
                <RailLink key={tab.id} to={tab.path} label={tab.label} icon={ICONS[tab.id]} active={lit(tab)} />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ))}
        {!document.documentElement.hasAttribute('data-demo') && <SidebarGroup className="py-1">
          <SidebarSeparator className="mx-0 mb-2" />
          <SidebarMenu className="gap-0.5">
            <SidebarMenuItem>
              <SidebarMenuButton
                disabled={phase !== 'idle'}
                tooltip={phase !== 'idle' ? BUSY_TITLE : t('Import hand histories (or drop files anywhere)')}
                onClick={() => setShowImportOverlay(true)}
                className={cn(BUTTON, 'disabled:opacity-50')}
              >
                <FolderUp aria-hidden />
                <span>{t('Import')}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <RailLink to="/databases" label={t('Data')} icon={Database} active={on('/databases')} />
            <RailLink to="/configuration" label={t('Settings')} icon={Settings} active={on('/configuration')} />
          </SidebarMenu>
        </SidebarGroup>}
      </SidebarContent>

      <SidebarFooter {...railLight} className="gap-2">
        <RailStatus />
        {!document.documentElement.hasAttribute('data-demo') && <><RailFeedback /><RailWorkspace /></>}
        <RailVersion />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
