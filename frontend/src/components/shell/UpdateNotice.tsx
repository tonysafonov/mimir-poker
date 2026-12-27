import { ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { releaseUrl } from '@/lib/electron';
import type { UpdateState } from './useUpdateState';
import { t } from '@/lib/i18n';

/** GitHub release bodies are untrusted text, including any embedded HTML or Markdown links. */
export function ReleaseNotes({ notes }: { notes: string }) {
  return <div className="pt-2 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{notes}</div>;
}

export default function UpdateNotice({ update }: { update: UpdateState }) {
  const { version, releaseNotes } = update;
  if (!version) return null;

  const link = (
    <a href={releaseUrl(version)} target="_blank" rel="noreferrer">
      <ExternalLink aria-hidden />
      {t('View on GitHub')}
    </a>
  );
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0">{t('Update v{version} available', { version })}</span>
      {releaseNotes && (
        <Dialog>
          <DialogTrigger asChild>
            <button
              type="button"
              className="shrink-0 rounded-control text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t("What's new?")}
            </button>
          </DialogTrigger>
          <DialogContent className="max-h-[calc(var(--app-h)*0.7)] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("What's new in v{version}", { version })}</DialogTitle>
              <DialogDescription asChild>
                <div><ReleaseNotes notes={releaseNotes} /></div>
              </DialogDescription>
            </DialogHeader>
            <Button variant="outline" size="sm" className="justify-self-start" asChild>{link}</Button>
          </DialogContent>
        </Dialog>
      )}
      <Button size="xs" variant="outline" className="h-5" asChild>{link}</Button>
      <button
        type="button"
        className="shrink-0 rounded-control p-0.5 text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        onClick={update.dismiss}
        aria-label={t('Hide update notice')}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
