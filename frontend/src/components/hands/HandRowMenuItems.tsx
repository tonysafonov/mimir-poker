import { t } from '@/lib/i18n';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import MarkMenuItems from '@/components/marked/MarkMenuItems';
import { useHandAttach } from '@/components/hands/hand-attach-context';
import { copyHandHistory } from '@/components/hands/handListActions';
import { SPOT_FULL_MESSAGE, spotFull } from '@/lib/spots/saved';

/**
 * Context-menu items of a hand row, in Hand2Note's order: Open In Replayer, Show Hand Details, (lists that offer it) Add To Player
 * Note, Mark… (the one mark panel), Copy / Show Hand History, and (lists that can export their filtered result)
 * Export Hands To File… / Export Hands By Date…. Where a layout provides spots being worked on,
 * each gets an Attach item after the Mark items. Copy / Show Hand History are always shown: every
 * stored hand keeps its original text. Hand2Note's Add To Stat Note (stat popups only) has no
 * counterpart: Mimir Poker has no per-stat notes.
 */
export default function HandRowMenuItems({
  handId,
  playerId,
  marked,
  onOpenReplayer,
  onShowDetails,
  onPickTags,
  onShowHistory,
  onExport,
  onExportByDate,
  onAddPlayerNote,
  markShortcut = false,
}: {
  handId: string;
  playerId?: number;
  marked: boolean;
  onOpenReplayer: () => void;
  onShowDetails: () => void;
  onPickTags: (handId: string) => void;
  onShowHistory: () => void;
  onExport?: () => void;
  onExportByDate?: () => void;
  onAddPlayerNote?: () => void;
  /** The host opens the mark panel on M: the menu shows the key. */
  markShortcut?: boolean;
}) {
  const attach = useHandAttach();
  return (
    <>
      <ContextMenuItem onSelect={onOpenReplayer}>{t('Open In Replayer')}</ContextMenuItem>
      <ContextMenuItem onSelect={onShowDetails}>{t('Show Hand Details')}</ContextMenuItem>
      <ContextMenuSeparator />
      {onAddPlayerNote && (
        <>
          <ContextMenuItem onSelect={onAddPlayerNote}>{t('Add To Player Note')}</ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      <MarkMenuItems handId={handId} playerId={playerId} marked={marked} onPickTags={onPickTags} shortcut={markShortcut} />
      {attach?.spots.map((spot) => {
        const attached = spot.hand_ids.includes(handId);
        const full = !attached && spotFull(spot);
        return (
          <ContextMenuItem key={spot.id} disabled={attached || full} title={full ? SPOT_FULL_MESSAGE : undefined} onSelect={() => attach.attach(spot.id, handId)}>
            {attached ? t('Attached To') : t('Attach To')} {spot.name}{full && t(' (full)')}
          </ContextMenuItem>
        );
      })}
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => void copyHandHistory(handId, playerId)}>{t('Copy Hand History')}</ContextMenuItem>
      <ContextMenuItem onSelect={onShowHistory}>{t('Show Hand History')}</ContextMenuItem>
      {onExport && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={onExport}>{t('Export Hands To File…')}</ContextMenuItem>
          {onExportByDate && <ContextMenuItem onSelect={onExportByDate}>{t('Export Hands By Date…')}</ContextMenuItem>}
        </>
      )}
    </>
  );
}
