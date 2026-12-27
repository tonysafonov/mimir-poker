import { t } from '@/lib/i18n';
import { ContextMenuItem, ContextMenuShortcut } from '@/components/ui/context-menu';

/**
 * A hand row's mark item: "Mark…" opens the one mark panel (MarkPanel: marked, what the hand
 * shows, the user's tags), the same as key M and the Mark button of a hand being read. `onPickTags`
 * opens it for the hand (the host renders it); `shortcut`: the host listens to M.
 */
export default function MarkMenuItems({ handId, marked, onPickTags, shortcut = false }: {
  handId: string;
  playerId?: number;
  marked: boolean;
  onPickTags: (handId: string) => void;
  shortcut?: boolean;
}) {
  return (
    <ContextMenuItem onSelect={() => onPickTags(handId)}>
      {marked ? t('Marked…') : t('Mark…')}
      {shortcut && <ContextMenuShortcut>M</ContextMenuShortcut>}
    </ContextMenuItem>
  );
}
