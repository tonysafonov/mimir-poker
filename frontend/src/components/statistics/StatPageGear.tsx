/**
 * The gear of a closable stat page header (Hand2Note's statistic page header menu): "Export As
 * Json…" saves that page's stat detail (value, hand-value / bet-size / board categories, next
 * actions) with the dashboard's player and filters.
 */
import { Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { t } from '@/lib/i18n';

export default function StatPageGear({ onExport }: { onExport: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={t('Stat page menu')}
        >
          <Settings className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={onExport}>{t('Export As Json…')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
