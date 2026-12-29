import { FolderSync, LayoutGrid } from 'lucide-react';
import { MimirMark } from '@/components/brand/MimirMark';
import { IconChip } from '@/components/ui/panel';
import { REPO_URL } from '@/lib/electron';
import { tr } from '../i18n';

const SOURCES = [
  { name: 'Hand2Note 4', what: tr('Original hand histories from your database folder', 'Исходные раздачи из папки базы') },
  { name: 'PokerTracker 4', what: tr('Exported hand history files', 'Файлы истории раздач после экспорта') },
  { name: 'Holdem Manager 3', what: tr('Exported hand history files', 'Файлы истории раздач после экспорта') },
];

const ARRIVES = [
  tr('The original hand histories, re-read from their text', 'Исходные истории раздач, заново прочитанные из текста'),
  tr('Tournament results from separate summary files', 'Итоги турниров из отдельных файлов'),
  tr('Duplicate hands skipped', 'Дубли пропускаются'),
];

const ROOMS = ['PokerStars', '888poker', 'WPN', 'Winamax', 'partypoker'];

/** Three sources converge on one panel: the old trackers on the left, what arrives on the right. */
export default function MigrationSection() {
  return (
    <section id="migrate" aria-labelledby="migrate-title" className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-5 sm:px-8">
      <div className="flex max-w-3xl flex-col gap-4">
        <h2 id="migrate-title" className="brand-title">{tr('Bring your hands with you.', 'Перенесите свои раздачи.')}</h2>
        <p className="brand-lede">
          {tr(
            'Choose your Hand2Note 4 database folder or export your hands from PokerTracker 4 or Holdem Manager 3 and load the files. For tournament results, add the summary files from your poker room.',
            'Выберите папку базы Hand2Note 4 или загрузите файлы раздач, экспортированные из PokerTracker 4 или Holdem Manager 3. Для результатов турниров добавьте файлы итогов из покер-рума.',
          )}
        </p>
      </div>

      <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)]">
        <ol className="flex flex-col gap-3">
          {SOURCES.map((s) => (
            <li key={s.name} className="flex flex-col gap-0.5 rounded-card border border-border-subtle bg-surface-sunken/60 px-5 py-4">
              <span className="text-lg font-semibold tracking-tight">{s.name}</span>
              <span className="text-sm text-muted-foreground">{s.what}</span>
            </li>
          ))}
        </ol>

        {/* Three lines meeting at the panel; hidden when the columns stack */}
        <svg viewBox="0 0 112 240" className="hidden h-auto w-full self-stretch lg:block" aria-hidden preserveAspectRatio="none">
          <defs>
            <linearGradient id="mig-line" x1="0" x2="1">
              <stop offset="0" stopColor="var(--border)" />
              <stop offset="1" stopColor="var(--highlight)" />
            </linearGradient>
          </defs>
          {[40, 120, 200].map((y) => (
            <path key={y} d={`M0 ${y} C 56 ${y}, 56 120, 112 120`} fill="none" stroke="url(#mig-line)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          ))}
          <circle cx="110" cy="120" r="3" fill="var(--highlight)" />
        </svg>

        <div className="brand-panel flex flex-col gap-4 p-6">
          <div className="flex items-center gap-3">
            <MimirMark className="size-8" />
            <span className="text-xl font-semibold tracking-tight">Mimir <span className="text-primary">Poker</span></span>
          </div>
          <ul className="flex flex-col gap-2.5 text-sm">
            {ARRIVES.map((a) => (
              <li key={a} className="flex gap-2.5">
                <span className="mt-2 size-1.5 shrink-0 rounded-pill bg-highlight" aria-hidden />
                {a}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="grid gap-10 border-t border-border-subtle pt-10 md:grid-cols-2">
        <div className="flex gap-4">
          <IconChip><FolderSync /></IconChip>
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-semibold">{tr('Hand history formats', 'Форматы историй раздач')}</h3>
            <p className="text-sm text-muted-foreground">
              {tr(
                'Check your room’s rules before importing files or watching folders. The formats below cover cash games and, except for WPN, tournaments.',
                'Перед импортом или включением автоимпорта проверьте правила рума. Ниже указаны форматы для кэша и, кроме WPN, для турниров.',
              )}
            </p>
            <p className="text-sm text-foreground">{ROOMS.join(' · ')}</p>
          </div>
        </div>
        <div className="flex gap-4">
          <IconChip><LayoutGrid /></IconChip>
          <div className="flex flex-col gap-2">
            <h3 className="text-base font-semibold">{tr('Check active filters', 'Проверьте активные фильтры')}</h3>
            <p className="text-sm text-muted-foreground">
              {tr(
                'The filter bar shows which filters apply on each tab. Home and Money use their own settings.',
                'На панели видно, какие фильтры действуют на вкладке. У «Главной» и «Денег» свои настройки.',
              )}
            </p>
          </div>
        </div>
      </div>
      <aside className="brand-panel brand-quiet flex flex-col gap-2 p-6 text-sm">
        <h3 className="text-base font-semibold">{tr('GGPoker restrictions', 'Ограничения GGPoker')}</h3>
        <p className="text-muted-foreground">
          {tr(
            'The GGPoker parser describes a file format. It gives no permission to use a tracker. Do not run Mimir Poker alongside the GGPoker client. Even with the client closed, do not import or convert GGPoker hands with third-party tools, share hand histories or give anyone access to PokerCraft data.',
            'Поддержка формата GGPoker не означает, что рум разрешает использовать трекер. Не запускайте Mimir Poker вместе с клиентом GGPoker. Даже после его закрытия нельзя импортировать или конвертировать раздачи GGPoker сторонними программами, делиться историями раздач или давать другим доступ к данным PokerCraft.',
          )}
        </p>
        <a href={tr(`${REPO_URL}#using-mimir-poker-with-ggpoker`, `${REPO_URL}/blob/main/README.ru.md#mimir-poker-и-ggpoker`)} className="self-start text-highlight hover:underline">
          {tr('Read the restrictions and policy', 'Подробнее об ограничениях и правилах рума')}
        </a>
      </aside>
    </section>
  );
}
