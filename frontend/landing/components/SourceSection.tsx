import { MimirMark } from '@/components/brand/MimirMark';
import SourceButtons from './SourceButtons';
import { tr } from '../i18n';

export default function SourceSection() {
  return (
    <section id="start" aria-labelledby="start-title" className="border-t border-border-subtle">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-8 px-5 pt-24 pb-28 text-center sm:px-8">
        <MimirMark className="size-14" />
        <div className="flex flex-col items-center gap-4">
          <h2 id="start-title" className="brand-title">{tr('Try the alpha with sample data.', 'Попробуйте альфа-версию на примерах.')}</h2>
          <p className="brand-lede">
            {tr(
              'This alpha runs from source. Follow the instructions for macOS, Linux or Windows, then choose “Use sample data” to explore 2,000 fictional hands in a separate workspace.',
              'Альфа-версия запускается из исходников. Следуйте инструкции для macOS, Linux или Windows. На первом экране нажмите «Взять тестовые данные», чтобы открыть 2 000 вымышленных раздач в отдельной базе.',
            )}
          </p>
        </div>
        <SourceButtons centered />
      </div>
    </section>
  );
}
