import { t } from '@/lib/i18n';
import { tx } from '@/lib/i18n/react';
import { Info } from 'lucide-react';
import { REPO_URL as REPO } from '@/lib/electron';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { appDescription } from '@/lib/brand';
import OptionRow from './OptionRow';
import logoUrl from '@/assets/brand/mimir-logo.webp';

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
      {children}
    </a>
  );
}

/**
 * About as one row: Mimir Poker and what it is (the full description on hover), the licence and
 * its source, privacy (the full sentence in the ⓘ), and how it is meant to be used with GGPoker
 * (the full note in a popover: it links to the policy).
 */
export default function AboutSection() {
  return (
    <OptionRow label={t('About')} help={t('Your database is local. Anyone with a share link can read the hand. The browser reads #d= locally. Older ?d= links send the hand to the server. Feedback goes to Telegram. See Privacy for details.')}>
      <span className="flex items-center gap-1.5 text-sm">
        <img src={logoUrl} alt="" width={16} height={16} className="size-4" draggable={false} />
        <span title={appDescription()}>Mimir Poker</span>
        <span className="text-subtle-foreground">·</span>
        <span title={t('Free software under the GNU Affero General Public License v3.0 only (AGPL-3.0-only).')}>AGPL</span>
        <span className="text-subtle-foreground">·</span>
        <ExtLink href={REPO}>{t('Source on GitHub')}</ExtLink>
        <span className="text-subtle-foreground">·</span>
        <ExtLink href={`${REPO}#privacy--network`}>{t('Privacy')}</ExtLink>
        <span className="text-subtle-foreground">·</span>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex items-center gap-1 rounded-control text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              <Info className="size-3.5" aria-hidden />
              GGPoker
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-96 flex-col gap-2 text-xs text-muted-foreground">
            <p>{t("Do not run Mimir Poker alongside the GGPoker client. Closing the client alone does not establish permission to import hands.")}</p>
            <p>
              {tx("GGPoker prohibits third-party tools for importing or converting hand histories from its tables or PokerCraft. Do not share GGPoker hands or give others access to PokerCraft data. See {policy}, §§ 7.2–7.3.", {
                policy: <ExtLink href="https://ggpoker.com/network/security-ecology-policy/">{t('Security & Ecology Policy')}</ExtLink>,
              })}
            </p>
          </PopoverContent>
        </Popover>
      </span>
    </OptionRow>
  );
}
