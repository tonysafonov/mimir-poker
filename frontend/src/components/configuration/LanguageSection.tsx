import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LOCALES, LOCALE_NAMES, currentLocale, t, type Locale } from '@/lib/i18n';
import { changeLocale } from '@/lib/i18n/load';
import OptionRow from './OptionRow';

/** The interface language (lib/i18n). A change reloads the window. */
export default function LanguageSection() {
  const locale = currentLocale();
  return (
    <OptionRow
      label={t('Language')}
      help={t('Applied at once: the window reloads. Stat names stay in English, the way players know them.')}
      changed={false}
    >
      <Select value={locale} onValueChange={(v) => { if (v !== locale) changeLocale(v as Locale); }}>
        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent>
          {LOCALES.map((l) => <SelectItem key={l} value={l}>{LOCALE_NAMES[l]}</SelectItem>)}
        </SelectContent>
      </Select>
    </OptionRow>
  );
}
