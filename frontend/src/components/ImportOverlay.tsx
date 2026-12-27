import { lazy, Suspense, useState } from 'react';
import { useImport } from '@/contexts/ImportContext';

// The dialog (and the Select / Tabs primitives it pulls in) is not part of the first paint: it loads
// the first time it is asked for and then stays mounted, so closing animates.
const ImportDialog = lazy(() => import('@/components/import/ImportDialog'));

/**
 * Mount point of the Import dialog (components/import/ImportDialog.tsx), opened by the rail's
 * Import button, the welcome view, the empty states and a drop on the window (DragDropOverlay).
 * Import progress never blocks the screen: the rail's foot shows it (and the welcome view, for an
 * empty workspace); the dialog shows it too while open, and the result at the end. A closed
 * dialog leaves the result to a toast (ImportContext).
 */
export default function ImportOverlay() {
  const { importDialog } = useImport();
  const [seen, setSeen] = useState(false);
  if (importDialog.open && !seen) setSeen(true);
  return <Suspense fallback={null}>{seen && <ImportDialog />}</Suspense>;
}
