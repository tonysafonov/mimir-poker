import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { toast } from 'sonner';
import { createWorkspace, updateWorkspace, getSites } from '@/lib/api';
import type { Workspace } from '@/contexts/WorkspaceContext';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { uniqueName } from '@/lib/config/logic';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { PRESET_COLORS } from './workspace-colors';
import { t } from '@/lib/i18n';

interface Props {
  /** null = create a new workspace */
  workspace: Workspace | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** Create / edit dialog. Mount it only while open (`key` per workspace) so its fields start fresh. */
export default function WorkspaceFormDialog({ workspace, onClose, onSaved }: Props) {
  const isCreating = workspace === null;
  const { workspaces } = useWorkspace();
  const [name, setName] = useState(() => workspace?.name ?? uniqueName('New database', workspaces.map((w) => w.name)));
  const [hero, setHero] = useState('');
  const [heroSite, setHeroSite] = useState('');
  const [desc, setDesc] = useState(workspace?.description ?? '');
  const [color, setColor] = useState<string | null>(workspace?.color ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const sitesQuery = useQuery({ queryKey: queryKeys.sites, queryFn: getSites, staleTime: Infinity });
  const sites = sitesQuery.data ?? [];
  // A nickname needs its site, otherwise the backend has nothing to attach it to
  const heroMissingSite = isCreating && hero.trim() !== '' && !heroSite;

  const save = async () => {
    if (!name.trim() || heroMissingSite || busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    setError(null);
    try {
      if (workspace) {
        await updateWorkspace(workspace.id, {
          name: name.trim(),
          description: desc.trim() || undefined,
          color: color ?? undefined,
        });
      } else {
        await createWorkspace({
          name: name.trim(),
          ...(hero.trim() ? { hero_username: hero.trim(), ...(heroSite ? { hero_site: heroSite } : {}) } : {}),
          description: desc.trim() || undefined,
          color: color ?? undefined,
        });
      }
      await onSaved();
      onClose();
    } catch (e) {
      const msg = e instanceof Error && e.message ? e.message : t('Could not save the database');
      setError(msg);
      toast.error(isCreating ? t('Create failed') : t('Save failed'), { description: msg });
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isCreating ? t('Create database') : t('Edit database')}</DialogTitle>
          <DialogDescription>
            {isCreating ? t('A database keeps its own hands and stats.') : t('Update this database.')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ws-name" className="text-sm font-medium">{t('Name')}</label>
            <Input
              id="ws-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              onFocus={(e) => { if (isCreating) e.currentTarget.select(); }}
              onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
            />
          </div>
          {isCreating ? (
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium">
                {t('Hero nickname')} <span className="text-muted-foreground font-normal">({t('optional')})</span>
              </label>
              <div className="flex gap-2">
                <Select value={heroSite} onValueChange={setHeroSite}>
                  <SelectTrigger aria-label={t('Site')} className="w-40 shrink-0">
                    <SelectValue placeholder={t('Site')} />
                  </SelectTrigger>
                  <SelectContent>
                    {sites.map((s) => (
                      <SelectItem key={s.code} value={s.code}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input value={hero} onChange={(e) => setHero(e.target.value)} placeholder={t('Nickname')} aria-label={t('Nickname')} />
              </div>
              {heroMissingSite && <p className="text-xs text-muted-foreground">{t('Pick the site this nickname plays on.')}</p>}
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">
              {t('Description')} <span className="text-muted-foreground font-normal">({t('optional')})</span>
            </label>
            <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">{t('Colour')}</label>
            <div className="flex items-center gap-1.5">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => setColor(c.value)}
                  aria-pressed={color === c.value}
                  className={cn(
                    'size-6 rounded-pill border-2 transition-colors',
                    color === c.value ? 'border-foreground ring-1 ring-primary' : 'border-transparent hover:border-muted-foreground/40',
                  )}
                  style={{ backgroundColor: c.value ?? 'var(--subtle-foreground)' }}
                  title={c.label}
                />
              ))}
            </div>
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button onClick={save} disabled={!name.trim() || heroMissingSite || saving}>
            {saving ? (isCreating ? t('Creating...') : t('Saving...')) : (isCreating ? t('Create') : t('Save'))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
