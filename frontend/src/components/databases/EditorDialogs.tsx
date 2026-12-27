import type { Workspace } from '@/contexts/WorkspaceContext';
import HeroAccountsSection from '@/components/HeroAccountsSection';
import AutoImportSection from '@/components/configuration/AutoImportSection';
import { SectionPlaceContext } from '@/components/configuration/settings-layout';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { t } from '@/lib/i18n';

/** Data › You: the database's hero accounts (typed nicknames per room, the detected ones, auto detection). */
export function HeroAccountsDialog({ ws, onClose }: { ws: Workspace; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Hero accounts')}</DialogTitle>
          <DialogDescription>{t('In {name}. Mimir Poker detects your accounts on import; add nicknames to override.', { name: ws.name })}</DialogDescription>
        </DialogHeader>
        <HeroAccountsSection key={ws.id} workspaceId={ws.id} workspaceName={ws.name} showTitle={false} />
      </DialogContent>
    </Dialog>
  );
}

// The dialog's title names the section: its heading line keeps only the ⓘ and Reset
const IN_DIALOG = { slot: null, titleShown: true, captionShown: true };

/** Data › Auto import: on/off, which database it imports into, the folders, archiving (config section auto_import, every database). */
export function AutoImportDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[calc(var(--app-h)*0.85)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Auto Import')}</DialogTitle>
          <DialogDescription>{t('Watches folders and imports new hands while you play. Needs the folders to hold hand history files (.txt).')}</DialogDescription>
        </DialogHeader>
        <SectionPlaceContext.Provider value={IN_DIALOG}>
          <AutoImportSection />
        </SectionPlaceContext.Provider>
      </DialogContent>
    </Dialog>
  );
}
