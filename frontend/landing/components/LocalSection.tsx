import { ArrowUpRight, FileCode2, HardDrive, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconChip } from '@/components/ui/panel';
import { REPO_URL } from '@/lib/electron';
import { tr } from '../i18n';

const points: { icon: ReactNode; title: string; body: ReactNode }[] = [
  {
    icon: <HardDrive />,
    title: tr('Local storage and analysis', 'Хранение и анализ на компьютере'),
    body: tr(
      'Mimir Poker imports hands into a local DuckDB database. You can review sessions without an account. Your browser or desktop profile can also cache results.',
      'Mimir Poker сохраняет раздачи в локальной базе DuckDB. Для разбора сессий не нужен аккаунт. Результаты могут оставаться и в кэше браузера или приложения.',
    ),
  },
  {
    icon: <ShieldCheck />,
    title: tr('Before you share a hand', 'Прежде чем поделиться раздачей'),
    body: tr(
      'Anyone with the link can read the hand. New links hide all player names by default. The browser reads the hand after # without sending it to mimirpoker.com in the request. Opening or previewing an older ?d= link still sends the hand to the site.',
      'Раздачу видят все, у кого есть ссылка. В новых ссылках по умолчанию скрыты все ники. Браузер читает раздачу после знака # и не отправляет её в запросе к mimirpoker.com. При открытии или предпросмотре старой ссылки с ?d= раздача по-прежнему уходит на сайт.',
    ),
  },
  {
    icon: <FileCode2 />,
    title: tr('Open source', 'Открытый код'),
    body: (
      <>
        {tr(
          'Inspect the import code, counting rules and tests on GitHub. The project uses the ',
          'Код импорта, правила расчёта и тесты доступны на GitHub. Лицензия проекта — ',
        )}
        <a href={`${REPO_URL}/blob/HEAD/LICENSE`} className="text-highlight hover:underline">AGPL-3.0-only</a>
        {tr(' license.', '.')}
      </>
    ),
  },
];

export default function LocalSection() {
  return (
    <section id="local" aria-labelledby="local-title" className="mx-auto flex w-full max-w-6xl flex-col gap-12 px-5 sm:px-8">
      <h2 id="local-title" className="brand-title max-w-3xl">{tr('Where your data goes.', 'Где хранятся данные и куда они уходят.')}</h2>
      <div className="grid gap-12 lg:grid-cols-12">
        <ul className="flex min-w-0 flex-col gap-8 lg:col-span-7">
          {points.map((p) => (
            <li key={p.title} className="flex gap-4">
              <IconChip>{p.icon}</IconChip>
              <div className="flex min-w-0 flex-col gap-1.5">
                <h3 className="text-lg font-semibold tracking-tight">{p.title}</h3>
                <div className="text-sm text-muted-foreground">{p.body}</div>
              </div>
            </li>
          ))}
          <li>
            <a href={tr(`${REPO_URL}#privacy--network`, `${REPO_URL}/blob/main/README.ru.md#приватность-и-сеть`)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-highlight hover:underline">
              {tr('What feedback and GitHub reports send', 'Какие данные уходят с отзывами и отчётами на GitHub')} <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </li>
        </ul>

        <aside aria-labelledby="limits-title" className="brand-panel brand-quiet flex min-w-0 flex-col gap-4 self-start p-6 lg:col-span-5">
          <h3 id="limits-title" className="text-base font-semibold">{tr('Before you try the alpha', 'Перед запуском альфа-версии')}</h3>
          <dl className="flex flex-col gap-4 text-sm">
            <div className="flex flex-col gap-1">
              <dt className="font-medium">{tr('No HUD yet.', 'HUD пока нет.')}</dt>
              <dd className="text-muted-foreground">
                {tr(
                  'Mimir Poker is for reviewing your hands after a session.',
                  'Mimir Poker — для разбора раздач после сессии.',
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="font-medium">{tr('Back up before upgrading.', 'Сделайте резервную копию.')}</dt>
              <dd className="text-muted-foreground">
                {tr(
                  'Start in an empty folder or use a copy. Opening an older database can convert it to a format older versions cannot read. The upgrade excludes iPoker hands and removes their notes, marks and tournament records.',
                  'Начните с пустой папки или копии базы. При запуске формат базы может измениться, и прежние версии её не откроют. После обновления раздачи iPoker исключаются из расчётов, а их заметки, метки и записи турниров удаляются.',
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="font-medium">{tr('Some formats are still to come.', 'Некоторые форматы ещё впереди.')}</dt>
              <dd className="text-muted-foreground">
                {tr('The WPN parser reads cash hands only.', 'Для WPN поддерживаются только раздачи кэш-игр.')}
              </dd>
            </div>
          </dl>
          <a href="#feedback" className="text-sm font-medium text-highlight hover:underline">
            {tr('Missing something else? Tell us.', 'Не хватает чего-то ещё? Напишите.')}
          </a>
        </aside>
      </div>
    </section>
  );
}
