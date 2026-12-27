import { t } from '@/lib/i18n';
import { ExternalLink, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { checkForUpdates, useUpdateState } from '@/components/shell/useUpdateState';
import { getElectronAPI, releaseUrl } from '@/lib/electron';
import OptionRow from './OptionRow';

export function appVersion(): string {
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ !== '0.0.0' ? __APP_VERSION__ : t('development build');
}

export default function UpdatesSection() {
  const canCheck = !!getElectronAPI()?.checkForUpdates;
  const { status, version } = useUpdateState();
  const checking = status === 'checking';

  return (
    <OptionRow
      label={t('Updates')}
      help={canCheck ? t('A manual check contacts GitHub. The app never downloads or installs updates.') : undefined}
      error={status === 'failed' ? t('Could not check for updates.') : null}
    >
      <div className="flex items-center gap-3">
        <span className="text-sm">{appVersion()}</span>
        {!canCheck ? (
          <span className="text-xs text-muted-foreground">{t('checked in the desktop app')}</span>
        ) : version ? (
          <>
            <span className="text-xs text-highlight">{t('Version {version} is available.', { version })}</span>
            <Button size="sm" asChild>
              <a href={releaseUrl(version)} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden />
                {t('View on GitHub')}
              </a>
            </Button>
          </>
        ) : (
          <>
            {status === 'checked' && <span role="status" className="text-xs text-muted-foreground">{t('No newer release.')}</span>}
            <Button variant="outline" size="sm" disabled={checking} onClick={checkForUpdates}>
              <RotateCw aria-hidden />
              {checking ? t('Checking…') : t('Check now')}
            </Button>
          </>
        )}
      </div>
    </OptionRow>
  );
}
