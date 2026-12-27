/**
 * Back / Forward in the frame's header (docs/specs/MODERN-UI.md "The frame"): screens and filter steps
 * together (lib/modern/nav-history.ts). Shortcuts ⌘[ / ⌘] (Ctrl elsewhere) and Alt+← / Alt+→, never
 * while typing. The mouse's side buttons: the browser handles them in the web app, Electron's main
 * process on Windows and Linux (electron/history-nav.js); on a Mac the app reads them here.
 */
import { useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';
import { getElectronAPI } from '@/lib/electron';
import { navCommand, navShortcut } from '@/lib/modern/nav-history';
import { useNavHistory } from '../filter/FilterContext';

function isEditable(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

const isMac = () => {
  const api = getElectronAPI();
  return api ? api.platform === 'darwin' : /Mac|iPhone|iPad/.test(navigator.userAgent);
};

export default function HistoryButtons() {
  const { canBack, canForward, go } = useNavHistory();
  const mac = isMac();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const dir = navCommand(e, mac, isEditable(e.target));
      if (dir === null || (dir < 0 ? !canBack : !canForward)) return;
      e.preventDefault();
      go(dir);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mac, canBack, canForward, go]);

  // Electron on a Mac: no app-command events, the side buttons reach the page (3 = back, 4 = forward)
  useEffect(() => {
    if (getElectronAPI()?.platform !== 'darwin') return;
    const onMouse = (e: MouseEvent) => {
      const dir = e.button === 3 ? -1 : e.button === 4 ? 1 : null;
      if (dir === null || (dir < 0 ? !canBack : !canForward)) return;
      e.preventDefault();
      go(dir);
    };
    window.addEventListener('mouseup', onMouse);
    return () => window.removeEventListener('mouseup', onMouse);
  }, [canBack, canForward, go]);

  const back = t('Back ({shortcut})', { shortcut: navShortcut(-1, mac) });
  const forward = t('Forward ({shortcut})', { shortcut: navShortcut(1, mac) });
  return (
    <div className="flex shrink-0 items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('Back')} disabled={!canBack} onClick={() => go(-1)}>
            <ChevronLeft aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{back}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('Forward')} disabled={!canForward} onClick={() => go(1)}>
            <ChevronRight aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{forward}</TooltipContent>
      </Tooltip>
    </div>
  );
}
