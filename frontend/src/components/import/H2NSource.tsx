import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { grouped, handCount } from '@/lib/format';
import { listH2NDatabases, type H2NDatabase } from '@/lib/api';
import { getElectronAPI } from '@/lib/electron';
import { folderNameOf, type ImportChoice } from '@/lib/import/dialog';
import { t } from '@/lib/i18n';

const OTHER = '__other';

type H2NChoice = Extract<ImportChoice, { kind: 'h2n' }>;

/**
 * Hand2Note 4 source of the Import dialog: the databases found in Hand2Note's default folder (the
 * first one picked), or another database folder (typed, or chosen with the folder picker in the
 * desktop app). Reports the pick; the dialog's button starts the import.
 */
export default function H2NSource({ onChange, disabled }: {
  onChange: (choice: H2NChoice | null) => void;
  disabled?: boolean;
}) {
  const [databases, setDatabases] = useState<H2NDatabase[] | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [customPath, setCustomPath] = useState('');
  const pickFolder = getElectronAPI()?.pickFolder;
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });

  // Once per mount: the dialog keeps this source mounted while it is open
  useEffect(() => {
    let live = true;
    listH2NDatabases()
      .then((r) => {
        if (!live) return;
        setDatabases(r.databases);
        const first = r.databases[0];
        setSelected(first ? first.path : OTHER);
        if (first) onChangeRef.current({ kind: 'h2n', path: first.path, name: first.name, hands: first.hands });
      })
      .catch(() => {
        if (!live) return;
        setDatabases([]);
        setSelected(OTHER);
      });
    return () => { live = false; };
  }, []);

  const report = (value: string, path: string) => {
    if (value === OTHER) {
      const p = path.trim();
      onChange(p ? { kind: 'h2n', path: p, name: folderNameOf(p), hands: null } : null);
      return;
    }
    const db = databases?.find((d) => d.path === value);
    onChange(db ? { kind: 'h2n', path: db.path, name: db.name, hands: db.hands } : null);
  };

  const select = (value: string) => {
    setSelected(value);
    report(value, customPath);
  };

  const typePath = (path: string) => {
    setCustomPath(path);
    setSelected(OTHER);
    report(OTHER, path);
  };

  return (
    <div className="flex flex-col gap-3">
      {databases === null ? (
        <p className="text-sm text-muted-foreground" role="status">{t('Looking for Hand2Note databases...')}</p>
      ) : (
        <RadioGroup value={selected} onValueChange={select} disabled={disabled} aria-label={t('Hand2Note database')} className="gap-1">
          {databases.length === 0 && (
            <p className="pb-1 text-sm text-muted-foreground">{t('No Hand2Note databases found in the default folder.')}</p>
          )}
          {databases.map((db) => (
            <label
              key={db.path}
              className="flex h-row cursor-pointer items-center gap-3 rounded-control px-2 hover:bg-overlay-hover has-[[data-state=checked]]:bg-overlay-selected"
            >
              <RadioGroupItem value={db.path} />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground" title={db.path}>{db.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{handCount(db.hands, grouped)}</span>
            </label>
          ))}
          <div className="flex items-center gap-3 rounded-control px-2 py-1 has-[[data-state=checked]]:bg-overlay-selected">
            <RadioGroupItem value={OTHER} aria-label={t('Another database folder')} />
            <Input
              value={customPath}
              disabled={disabled}
              onChange={(e) => typePath(e.target.value)}
              onFocus={() => { if (selected !== OTHER) select(OTHER); }}
              placeholder={t('Or paste a database folder path')}
              aria-label={t('Database folder path')}
              className="h-control-sm flex-1 text-xs"
            />
            {pickFolder && (
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={async () => {
                  const p = await pickFolder(customPath.trim() || undefined);
                  if (p) typePath(p);
                }}
              >
                {t('Choose…')}
              </Button>
            )}
          </div>
        </RadioGroup>
      )}
      <p className="text-xs text-muted-foreground">
        {t('Only original hand histories are read from Hand2Note 4. Import tournament summaries separately from the Files tab.')}
      </p>
    </div>
  );
}
