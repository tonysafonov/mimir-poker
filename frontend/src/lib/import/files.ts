/**
 * Which picked / dropped files an upload sends (POST /api/import/files/stream reads the same:
 * backend/app/api/import_hands.py TEXT_EXTENSIONS + .zip). .txt: hand histories and tournament
 * summaries; .zip: archives of them. Case-insensitive, as the backend. (.xml, iPoker's sessions,
 * is no longer read.)
 */
export const IMPORT_FILE_EXTENSIONS = ['.txt', '.zip'] as const;

/** The `accept` attribute of the file picker. */
export const IMPORT_FILE_ACCEPT = IMPORT_FILE_EXTENSIONS.join(',');

/** Human list for captions: ".txt or .zip". */
export const IMPORT_FILE_KINDS = '.txt or .zip';

export function isImportFile(name: string): boolean {
  const lower = name.toLowerCase();
  return IMPORT_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
