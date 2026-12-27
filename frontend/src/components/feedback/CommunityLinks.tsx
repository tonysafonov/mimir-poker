/**
 * Community links appear below the app's feedback form and in the website's community section.
 * Only configured links are shown. Labels
 * come from the caller (t() in the app, tr() on the landing). Links open in the system browser
 * (Electron's window-open handler sends https links there).
 */
import type { ComponentType } from 'react';
import { ArrowUpRight, Github, MessagesSquare, Send, Users, type LucideProps } from 'lucide-react';
import { communityLinks, type CommunityLink, type CommunityLinkId } from '@/lib/community';
import { cn } from '@/lib/utils';

const ICONS: Record<CommunityLinkId, ComponentType<LucideProps>> = {
  'telegram-channel': Send,
  'telegram-chat': Users,
  discussions: MessagesSquare,
  issues: Github,
};

export type CommunityLabels = Record<CommunityLinkId, { title: string; hint: string }>;

export default function CommunityLinks({
  labels, links = communityLinks(), className,
}: {
  labels: CommunityLabels;
  links?: CommunityLink[];
  className?: string;
}) {
  if (links.length === 0) return null;
  return (
    <ul className={cn('flex flex-col gap-1', className)}>
      {links.map((l) => {
        const Icon = ICONS[l.id];
        return (
          <li key={l.id}>
            <a
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex items-start gap-3 rounded-control px-2 py-1.5 transition-colors hover:bg-overlay-hover"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1 text-sm font-medium">
                  {labels[l.id].title}
                  <ArrowUpRight className="size-3.5 text-subtle-foreground" aria-hidden />
                </span>
                <span className="text-xs text-muted-foreground">{labels[l.id].hint}</span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
