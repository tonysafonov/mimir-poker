/**
 * The General matrix request of a filter (GET /api/general): the workspace, the target and the
 * matrix's chain (lib/modern/filter.ts `matrixChain`), without UI-only step fields. One function, so
 * the Stats tab and Review's usual game ask with the same key and share the cached grid. Pure.
 */
import type { GeneralFilterParams } from '@/lib/api-general';
import { targetOf } from '@/lib/players/target';
import type { TargetParams } from '@/lib/players/types';
import { stripUiFields } from '@/lib/reports/steps';
import type { Step } from '@/lib/reports/types';

export function matrixParams(workspaceId: number, target: TargetParams, chain: readonly Step[]): GeneralFilterParams {
  const p: GeneralFilterParams = { workspace_id: workspaceId, ...targetOf(target) };
  const steps = stripUiFields(chain, false);
  if (steps.length > 0) p.chain = steps;
  return p;
}
