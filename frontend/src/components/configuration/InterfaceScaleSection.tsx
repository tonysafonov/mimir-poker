import { useState } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { t } from '@/lib/i18n';
import { DEFAULT_UI_SCALE, UI_SCALES, setUiScale, storedUiScale, uiScaleLabel } from '@/lib/ui-scale';
import OptionRow from './OptionRow';

/** The whole window's zoom (lib/ui-scale.ts): applied at once, kept on this computer. */
export default function InterfaceScaleSection() {
  const [scale, setScale] = useState(storedUiScale);
  const pick = (value: string) => {
    if (!value) return;
    const next = Number(value);
    setScale(next);
    setUiScale(next);
  };
  return (
    <OptionRow
      label={t('Interface scale')}
      help={t('Makes everything in the window larger or smaller: text, tables, menus. Applied at once.')}
      changed={scale !== DEFAULT_UI_SCALE}
    >
      <ToggleGroup type="single" variant="outline" size="sm" value={String(scale)} onValueChange={pick} aria-label={t('Interface scale')}>
        {UI_SCALES.map((s) => (
          <ToggleGroupItem key={s} value={String(s)} className="px-2.5 tabular-nums">{uiScaleLabel(s)}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </OptionRow>
  );
}
