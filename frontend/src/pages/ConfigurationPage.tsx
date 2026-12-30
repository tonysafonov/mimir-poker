/**
 * Settings (docs/specs/MODERN-UI.md "Settings"): one short page of "label — control" rows, how the
 * app reads and shows: Language, Interface scale, Day starts at, Session ends after a break of,
 * Regular (the rule and the Fish / Reg rules in one line, Edit opens them), Room clocks (in one line, Edit opens the rooms),
 * then Updates and About. Everything with a status lives in Data; hand tags in Hands; rakeback and
 * bonuses in Money. Old `/configuration/<id>` links lead to their new place
 * (lib/config/settings-map.ts `settingsRedirect`); `/configuration#<row>` scrolls to the row.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import ConnectionsSection from '@/components/configuration/ConnectionsSection';
import OptionRow from '@/components/configuration/OptionRow';
import LanguageSection from '@/components/configuration/LanguageSection';
import InterfaceScaleSection from '@/components/configuration/InterfaceScaleSection';
import OtherSection from '@/components/configuration/OtherSection';
import RegularsSection from '@/components/configuration/RegularsSection';
import PokerSitesSection from '@/components/configuration/PokerSitesSection';
import UpdatesSection from '@/components/configuration/UpdatesSection';
import AboutSection from '@/components/configuration/AboutSection';
import { SectionPlaceContext } from '@/components/configuration/settings-layout';
import { useConfigSection } from '@/components/configuration/useConfigSection';
import { getSites } from '@/lib/api';
import type { GameTypesConfig, PlayerClassRules, RoomsConfig } from '@/lib/config/types';
import { clocksSummary, isSettingsRow, regularRowSummary, settingsRedirect, settingsRowId, type SettingsRow } from '@/lib/config/settings-map';
import { t, tc } from '@/lib/i18n';
import { queryKeys } from '@/lib/query-keys';

const REBUILD_NOTE = () => t('A change applies to the hands you already have once statistics are rebuilt: the bar above the screen offers it. New hands follow it at once.');
// Only the reg rule is in the rebuild fingerprint; the Fish and Reg rules of your own read the
// classification columns and need no rebuild (lib/config/types.ts PlayerClassRules)
const REG_RULE_REBUILD_NOTE = () => t('A change to the reg rule applies to the hands you already have once statistics are rebuilt: the bar above the screen offers it. New hands follow it at once. Your Fish and Reg rules apply at once, no rebuild needed.');

// In an editor dialog its title names the section: the heading line keeps the ⓘ and Reset
const IN_DIALOG = { slot: null, titleShown: true, captionShown: true };

/** A row whose value is a summary, with Edit opening the full editor in a dialog. */
function EditorRow({ row, label, help, summary, title, description, note = REBUILD_NOTE(), children }: {
  row: SettingsRow;
  label: string;
  help: string;
  summary: string | null;
  title: string;
  description: string;
  /** The line under the editor: what needs a rebuild. */
  note?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div id={settingsRowId(row)} className="scroll-mt-4">
      <OptionRow label={label} help={help}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm text-muted-foreground" title={summary ?? undefined}>{summary ?? t('Loading…')}</span>
          <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>{t('Edit')}</Button>
        </span>
      </OptionRow>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(var(--app-h)*0.85)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <SectionPlaceContext.Provider value={IN_DIALOG}>{children}</SectionPlaceContext.Provider>
          <p className="text-xs text-muted-foreground">{note}</p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RegularRow() {
  const { env } = useConfigSection<GameTypesConfig>('game_types');
  const rules = useConfigSection<PlayerClassRules>('player_class_rules');
  return (
    <EditorRow
      row="regulars"
      label={tc('settings', 'Regular')}
      help={env?.value.reg_rule.six_max_profile ? t('Only six-seat cash tables determine the automatic class. Your saved ranges return when you switch this off.') : t('A player with enough hands is a regular when every range holds; everyone else is a fish. Applies to every database; a reg rule change needs a rebuild, your Fish and Reg rules do not.')}
      summary={env ? regularRowSummary(env.value.reg_rule, rules.env?.value) : null}
      title={t('Who is regular?')}
      description={env?.value.reg_rule.six_max_profile ? t('6-max cash · Fish from 10 hands, Reg from 20') : t('A player with enough hands is a regular when every range below holds. Everyone else is a fish.')}
      note={REG_RULE_REBUILD_NOTE()}
    >
      <RegularsSection />
    </EditorRow>
  );
}

function ClocksRow() {
  const { env } = useConfigSection<RoomsConfig>('rooms');
  const sites = useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
  return (
    <EditorRow
      row="room-clocks"
      label={t('Room clocks')}
      help={t("Hand times of every room are shown on your computer's clock. Shift a room by whole hours when its histories were written on another clock.")}
      summary={env && sites.data ? clocksSummary(env.value, sites.data) : null}
      title={t('Room clocks')}
      description={t("Hand times of every room are shown on your computer's clock. Shift a room by whole hours when its histories were written on another clock.")}
    >
      <PokerSitesSection />
    </EditorRow>
  );
}

export default function ConfigurationPage() {
  const { section: param } = useParams<{ section?: string }>();
  const { hash } = useLocation();
  const redirect = settingsRedirect(param, hash);
  const anchor = hash.replace(/^#/, '');

  useEffect(() => {
    if (redirect || !isSettingsRow(anchor)) return;
    document.getElementById(settingsRowId(anchor))?.scrollIntoView({ block: 'center' });
  }, [redirect, anchor]);

  if (redirect) return <Navigate replace to={redirect} />;

  return (
    <div className="mx-auto flex max-w-3xl flex-col pb-gutter">
      <div id={settingsRowId('language')}><LanguageSection /></div>
      <div id={settingsRowId('scale')}><InterfaceScaleSection /></div>
      <div id={settingsRowId('sessions')}><OtherSection /></div>
      <RegularRow />
      <ClocksRow />
      <ConnectionsSection />
      <div className="mt-4" id={settingsRowId('updates')}><UpdatesSection /></div>
      <div id={settingsRowId('about')}><AboutSection /></div>
    </div>
  );
}
