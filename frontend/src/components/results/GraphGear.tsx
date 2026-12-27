import { Settings2 } from 'lucide-react';
import { graphUnit, unitPatch, type GraphPrefs } from '@/lib/results/graph-prefs';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { t } from '@/lib/i18n';

/**
 * The graph's gear (Hand2Note's): Y units (Big Blinds / Money on a cash graph,
 * Big Blinds / Chips on a tournament hand graph, each type remembered apart) and the line toggles,
 * one global setting. Hand2Note's "Units (X)" group belongs to its tournament results graph (one
 * point per tournament), which Mimir Poker doesn't draw: hand graphs are always per hand.
 */
export default function GraphGear({ prefs, set, tournament, units = true }: {
  prefs: GraphPrefs;
  set: (p: Partial<GraphPrefs>) => void;
  tournament: boolean;
  /** The Units (Y) group; off where the graph's unit is fixed (Results' tournament hand graph: bb). */
  units?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        aria-label={t('Graph settings')}
        title={t('Graph settings')}
        className="inline-flex size-6 items-center justify-center rounded-control text-muted-foreground outline-none hover:bg-overlay-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-overlay-selected data-[state=open]:text-foreground"
      >
        <Settings2 className="size-3.5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {units && (
          <>
            <DropdownMenuLabel className="text-label text-muted-foreground">{t('Units (Y)')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={graphUnit(prefs, tournament)} onValueChange={(v) => set(unitPatch(v, tournament))}>
              <DropdownMenuRadioItem value="bb" onSelect={(e) => e.preventDefault()}>{t('Big Blinds')}</DropdownMenuRadioItem>
              {/* a tournament hand's money is chips (hand_players.won_chips): its graph offers Chips */}
              {tournament ? (
                <DropdownMenuRadioItem value="chips" onSelect={(e) => e.preventDefault()}>{t('Chips')}</DropdownMenuRadioItem>
              ) : (
                <DropdownMenuRadioItem value="usd" onSelect={(e) => e.preventDefault()}>{t('Money')}</DropdownMenuRadioItem>
              )}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuCheckboxItem checked={prefs.ev} onCheckedChange={(v) => set({ ev: v === true })} onSelect={(e) => e.preventDefault()}>
          {t('Show All-in EV')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={prefs.showdown} onCheckedChange={(v) => set({ showdown: v === true })} onSelect={(e) => e.preventDefault()}>
          {t('Show amount won at showdown')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={prefs.nonShowdown} onCheckedChange={(v) => set({ nonShowdown: v === true })} onSelect={(e) => e.preventDefault()}>
          {t('Show amount won without showdown')}
        </DropdownMenuCheckboxItem>
        {/* Configuration > Rakeback / Bonuses; a tournament hand graph in chips has no such line */}
        {!tournament && (
          <DropdownMenuCheckboxItem checked={prefs.rakeback} onCheckedChange={(v) => set({ rakeback: v === true })} onSelect={(e) => e.preventDefault()}>
            {t('Show amount won with rakeback and bonuses')}
          </DropdownMenuCheckboxItem>
        )}
        <DropdownMenuCheckboxItem checked={prefs.poi} onCheckedChange={(v) => set({ poi: v === true })} onSelect={(e) => e.preventDefault()}>
          {t('Show points of interest')}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
