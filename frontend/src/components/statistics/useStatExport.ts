/**
 * Export one stat's detail as JSON (the Stats tab's stat detail panel): its CellDetail, cached by its popup or fetched, with the scope (lib/statistics/export).
 */
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { cellDetailQueryKey, getCellDetail } from '@/lib/api-general';
import type { GeneralFilterParams } from '@/lib/api-general';
import { downloadJson, statExportFileName, statExportPayload, type ExportScope } from '@/lib/statistics/export';
import { t } from '@/lib/i18n';

export function useStatExport(params: GeneralFilterParams, scope: ExportScope): (cellId: string) => void {
  const qc = useQueryClient();
  return (cellId: string) => {
    void qc.fetchQuery({
      queryKey: cellDetailQueryKey(cellId, params),
      queryFn: ({ signal }) => getCellDetail(cellId, params, signal),
      staleTime: Infinity,
    }).then((stat) => downloadJson(statExportPayload(scope, cellId, stat), statExportFileName(scope, cellId)))
      .catch(() => toast.error(t('Could not export the stat.')));
  };
}
