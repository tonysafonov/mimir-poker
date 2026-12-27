/**
 * Share the player card as an image. Nothing leaves the computer: the player saves or copies a PNG
 * and decides where it goes. The name and the money start on (money off while Home hides it) and
 * can be switched off here.
 */
import { createElement, useEffect, useMemo, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { toast } from 'sonner';
import mascotUrl from '@/assets/brand/mimir-mascot.webp';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { shareDefaults, sharedCard, type PlayerCardModel, type ShareOptions } from '@/lib/home/card';
import { cardBlob, drawPlayerCard, iconImages } from '@/lib/home/card-image';
import { BADGE_ICONS } from './BadgeCabinet';
import { t } from '@/lib/i18n';

export default function ShareCardDialog({ card, hideMoney, onClose }: { card: PlayerCardModel; hideMoney: boolean; onClose: () => void }) {
  const [options, setOptions] = useState<ShareOptions>(() => shareDefaults(hideMoney));
  // A state, not a ref: the dialog's portal mounts the canvas after this component's first effect
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const shared = useMemo(() => sharedCard(card, options), [card, options]);
  const [icons, setIcons] = useState<Record<string, HTMLImageElement>>({});

  // The medals' icons as SVG images for the canvas, in the colour they wear on the shelf. The
  // server renderer loads with this dialog only.
  useEffect(() => {
    let live = true;
    void (async () => {
      const { renderToStaticMarkup } = await import('react-dom/server');
      const color = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
      const svgs: Record<string, string> = {};
      for (const b of card.topBadges) {
        const Icon = BADGE_ICONS[b.def.id];
        if (Icon) svgs[b.def.id] = renderToStaticMarkup(createElement(Icon, { size: 88, color, strokeWidth: 2 }));
      }
      const images = await iconImages(svgs);
      if (live) setIcons(images);
    })().catch(() => { /* the medals are drawn without icons */ });
    return () => { live = false; };
  }, [card.topBadges]);

  useEffect(() => {
    if (canvas) drawPlayerCard(canvas, shared, mascotUrl, icons).catch((e: Error) => toast.error(e.message));
  }, [canvas, shared, icons]);

  const save = async () => {
    if (!canvas) return;
    const url = URL.createObjectURL(await cardBlob(canvas));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Mimir Poker card.png';
    a.click();
    URL.revokeObjectURL(url);
  };

  const copy = async () => {
    if (!canvas) return;
    try {
      const blob = await cardBlob(canvas);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast.success(t('Card copied'));
    } catch {
      toast.error(t('Could not copy the image. Save it instead.'));
    }
  };

  const toggle = (key: keyof ShareOptions) => (on: boolean) => setOptions((o) => ({ ...o, [key]: on }));

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Share your card')}</DialogTitle>
          <DialogDescription>{t('Saved or copied as an image. Nothing is uploaded.')}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-gutter">
          <canvas ref={setCanvas} aria-label={t('Card preview')} className="h-auto w-56 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="share-name" className="text-sm">{t('Show my name')}</label>
              <Switch id="share-name" checked={options.showName} onCheckedChange={toggle('showName')} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="share-money" className="text-sm">{t('Show money')}</label>
              <Switch id="share-money" checked={options.showMoney} onCheckedChange={toggle('showMoney')} />
            </div>
            <div className="mt-auto flex flex-col gap-1.5">
              <Button onClick={() => void save()}><Download aria-hidden /> {t('Save image')}</Button>
              <Button variant="outline" onClick={() => void copy()}><Copy aria-hidden /> {t('Copy image')}</Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
