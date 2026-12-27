/** The eye that hides money on Home and Review (hooks/useHideMoney.ts). */
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

export default function HideMoneyButton({ hidden, onToggle }: { hidden: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onToggle} aria-pressed={hidden} title={hidden ? t('Show money') : t('Hide money')}>
      {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      {hidden ? t('Money hidden') : t('Money shown')}
    </Button>
  );
}
