/**
 * Opening the app's feedback window from anywhere: the rail item, "Report" on a failed
 * import or rebuild, the Help menu (Electron). The window itself (components/feedback/FeedbackHost)
 * subscribes. A report adds its code to the optional technical info.
 */
import type { ErrorCode } from './diagnostics';
import { recordError } from './errors';

type Listener = () => void;

/** 0 = closed; otherwise the number of this opening (each opening rebuilds the technical info). */
let session = 0;
let openings = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const l of listeners) l();
}

export function openFeedback(report?: ErrorCode): void {
  if (report) recordError(report);
  openings += 1;
  session = openings;
  emit();
}

export function closeFeedback(): void {
  session = 0;
  emit();
}

/** The open window's opening number, 0 when closed (a useSyncExternalStore snapshot). */
export function feedbackSession(): number {
  return session;
}

export function subscribeFeedback(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
