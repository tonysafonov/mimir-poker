import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export default function Pagination({
  page,
  totalPages,
  perPage,
  onPageChange,
  onPerPageChange,
}: {
  page: number;
  totalPages: number;
  perPage: number;
  onPageChange: (p: number) => void;
  onPerPageChange: (pp: number) => void;
}) {
  return (
    <div className="flex items-center justify-between py-2 px-1">
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
        >
          &lsaquo; {t('Prev')}
        </Button>
        <span className="text-[12px] text-text-muted">
          {t('Page {page} of {total}', { page, total: totalPages })}
        </span>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
        >
          {t('Next')} &rsaquo;
        </Button>
      </div>
      <Select
        value={String(perPage)}
        onValueChange={(v) => onPerPageChange(Number(v))}
      >
        <SelectTrigger className="w-[120px] h-7 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="25">{t('{n} per page', { n: 25 })}</SelectItem>
          <SelectItem value="50">{t('{n} per page', { n: 50 })}</SelectItem>
          <SelectItem value="100">{t('{n} per page', { n: 100 })}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
