import { MimirMark } from '@/components/brand/MimirMark';
import SourceButtons from './SourceButtons';
import { tr } from '../i18n';

export default function SourceSection() {
  return <section id="start" className="border-t border-border-subtle">
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-5 px-5 py-16 text-center">
      <MimirMark className="size-12" />
      <h2 className="brand-title">Mimir Poker</h2>
      <p className="brand-lede">{tr('The alpha runs from source on Windows, macOS and Linux. You can try the replay right here.',
        'Альфа пока запускается из исходников на Windows, macOS и Linux. Реплеер можно попробовать прямо здесь.')}</p>
      <SourceButtons centered />
      <details className="landing-details text-left">
        <summary>{tr('Upgrading? Back up first.', 'Обновляешься? Сначала сделай копию базы.')}</summary>
        <p>{tr('Use an empty folder or a copy. The new database format may not open in older versions. Upgrading excludes iPoker hands and deletes their notes, tags and tournament records.',
          'Начни с пустой папки или копии базы. Новый формат может не открыться в прежних версиях. Обновление исключает раздачи iPoker из расчётов и удаляет их заметки, метки и записи турниров.')}</p>
      </details>
    </div>
  </section>;
}
