import { t } from '@/lib/i18n';
/** Loading / error placeholders shared by the Configuration sections. */
export function ConfigLoading() {
  return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
}

export function ConfigError({ error }: { error: unknown }) {
  return (
    <p role="alert" className="text-sm text-money-neg">
      {t("Couldn't load this section.")} {error instanceof Error ? error.message : ''}
    </p>
  );
}
