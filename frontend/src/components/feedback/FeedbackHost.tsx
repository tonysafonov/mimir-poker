/**
 * The app's feedback window, mounted once in the shell; opened by lib/feedback/open.ts
 * (the rail's Feedback item, "Report" on a failed import or rebuild, Help › Send Feedback… in the
 * desktop app). The form on top, the project's venues under it (lib/community.ts).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { getElectronAPI } from '@/lib/electron';
import { recentErrors } from '@/lib/feedback/errors';
import { closeFeedback, feedbackSession, openFeedback, subscribeFeedback } from '@/lib/feedback/open';
import { buildTech } from '@/lib/feedback/tech';
import { currentLocale, t } from '@/lib/i18n';
import CommunityLinks, { type CommunityLabels } from './CommunityLinks';
import FeedbackForm, { type FeedbackCopy } from './FeedbackForm';

function appCopy(): FeedbackCopy {
  return {
    message: t('What happened, or what is missing?'),
    messagePlaceholder: t('Describe the issue or idea. Use fictional examples only. Leave out real hands, names and file paths.'),
    email: t('Email for a reply (optional)'),
    emailHint: t('Leave this blank if you do not need a reply.'),
    attach: t('Attach technical info'),
    attachHint: t('Version, system, language, hand and database counts, screen and recent error codes.'),
    showSent: t('Show what is sent'),
    techLabels: {
      app_version: t('Version'),
      os: t('System'),
      arch: t('Processor'),
      language: t('Language'),
      hands: t('Cash hands'),
      tournament_hands: t('Tournament hands'),
      databases: t('Databases'),
      screen: t('Screen'),
      errors: t('Recent error codes'),
    },
    send: t('Send'),
    sending: t('Sending…'),
    sentTitle: t('Sent. Thank you.'),
    sentBody: t('If you left an email address, the developer can reply there.'),
    sendAnother: t('Write another'),
    problems: {
      message_short: t('Write a few words first.'),
      message_long: t('Too long: 4,000 characters at most.'),
      email: t('This does not look like an email address.'),
    },
    errors: {
      invalid: t('The message was not accepted. Please write to us on GitHub instead.'),
      forbidden: t('The message was not accepted. Please write to us on GitHub instead.'),
      rate_limited: t('Too many messages from this address. Please try again in a few minutes.'),
      too_soon: t('Your message is still here. Wait a few seconds and press Send again.'),
      unavailable: t('Feedback is not reachable right now. Your text is kept: try again later, or use a link below.'),
      network: t('No connection to mimirpoker.com. Your text is kept: try again later, or use a link below.'),
    },
  };
}

export function appCommunityLabels(): CommunityLabels {
  return {
    'telegram-channel': { title: t('Telegram channel'), hint: t('Releases and how the numbers are counted') },
    'telegram-chat': { title: t('Telegram chat'), hint: t('Questions, answered by players and the developer') },
    discussions: { title: t('GitHub Discussions'), hint: t('Questions and ideas, in English') },
    issues: { title: t('GitHub Issues'), hint: t('Report bugs with fictional examples only') },
  };
}


export default function FeedbackHost() {
  // 0 = closed; a new number on every opening
  const session = useSyncExternalStore(subscribeFeedback, feedbackSession);
  const open = session > 0;
  const { pathname } = useLocation();
  const { workspaces, activeWorkspace } = useWorkspace();

  // Help › Send Feedback… in the desktop app
  useEffect(() => getElectronAPI()?.onOpenFeedback?.(() => openFeedback()), []);

  // Built on each opening, so the preview shows the errors up to that moment
  const tech = useMemo(() => {
    const api = getElectronAPI();
    return buildTech({
      appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : null,
      platform: api?.platform ?? null,
      arch: api?.arch ?? null,
      isElectron: api?.isElectron === true,
      userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      language: currentLocale(),
      hands: activeWorkspace?.hand_count ?? null,
      tournamentHands: activeWorkspace?.tournament_hand_count ?? null,
      databases: workspaces.length || null,
      pathname,
      errors: recentErrors(),
    });
    // session: rebuild on every opening
  }, [session, activeWorkspace, workspaces.length, pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? openFeedback() : closeFeedback())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Feedback')}</DialogTitle>
          <DialogDescription>
            {t('When you send feedback, mimirpoker.com (Vercel) forwards your message, language, source, optional email and any attached details to the developer’s Telegram chat.')}
            {' '}{t('The site uses your IP address and time spent on the form to limit spam. You can also use this form to request a copy, correction or deletion of past feedback.')}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <FeedbackForm key={session} copy={appCopy()} source="app" lang={currentLocale()} tech={tech} autoFocus />
        )}
        <Separator />
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-subtle-foreground">{t('Or find us')}</span>
          <CommunityLinks labels={appCommunityLabels()} className="-mx-2" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
