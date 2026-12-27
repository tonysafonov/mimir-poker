/**
 * Switching a room to a fixed deal while it has rakeback amounts entered: the deal's percent becomes the
 * Stats tab's Rakeback, so those amounts would be counted again as Bonus. The player chooses: keep them
 * as bonuses, or delete them; Cancel leaves the room as it was.
 */
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { plural } from '@/lib/format';
import { t } from '@/lib/i18n';

export default function FixedDealDialog({ room, count, onKeep, onDelete, onCancel }: {
  room: string;
  count: number;
  onKeep: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('{room}: a fixed deal', { room })}</DialogTitle>
          <DialogDescription>
            {t('{room} has {amounts} entered. With a fixed deal the Rakeback stat counts its rakeback from the percent, so these amounts would count twice. Keep them as bonuses, or delete them?', { room, amounts: `${count} ${plural(count, 'rakeback amount')}` })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
          <Button variant="outline" onClick={onDelete}>{t('Delete them')}</Button>
          <Button onClick={onKeep}>{t('Keep as bonuses')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
