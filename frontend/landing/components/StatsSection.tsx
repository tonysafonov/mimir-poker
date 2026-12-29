import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { REPO_URL } from '@/lib/electron';
import { LANG, STATS_URL, tr } from '../i18n';

const SPEC_URL = `${REPO_URL}/blob/HEAD/docs/specs/H2N-COMPATIBLE-STATS.md`;

export default function StatsSection() {
  return (
    // Keep the original fragment for links to the old comparison.
    <section id="parity" aria-labelledby="stats-title" className="mx-auto grid w-full max-w-6xl items-center gap-10 px-5 sm:px-8 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <h2 id="stats-title" className="brand-title">{tr('See which hands count.', 'Узнайте, какие раздачи входят в стат.')}</h2>
        <p className="brand-lede">
          {tr(
            'Open any of the 102 cells in Stats. See the formula, the hands that counted, the chances you passed up and the hands left out. Replay a decision to check the result yourself.',
            'Откройте любую из 102 ячеек «Статистики». Посмотрите формулу, засчитанные действия, упущенные возможности и исключённые руки. Проверьте решение в реплеере.',
          )}
        </p>
        <a href={STATS_URL[LANG]} className="inline-flex items-center gap-2 self-start font-semibold text-highlight hover:underline">
          {tr('Explore Mimir Open Stats', 'Открыть Mimir Open Stats')} <ArrowRight className="size-4" aria-hidden />
        </a>
        <a href={SPEC_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 self-start text-sm text-highlight hover:underline">
          {tr('Counting rules and past comparisons', 'Правила расчёта и прошлые сверки')} <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      </div>
      <div className="brand-panel brand-quiet flex flex-col gap-4 p-6">
        <h3 className="text-xl font-semibold tracking-tight">
          {tr('Why ', 'Почему у ')}<a className="text-highlight hover:underline" href={STATS_URL[LANG] + '/vpip'}>VPIP</a>
          {tr(' and ', ' и ')}<a className="text-highlight hover:underline" href={STATS_URL[LANG] + '/pfr'}>PFR</a>
          {tr(' can have different samples', ' бывают разные выборки')}
        </h3>
        <p className="text-muted-foreground">
          {tr(
            'An opponent goes all-in preflop and covers your stack. You can call or fold. That decision counts as an opportunity for VPIP. You can’t raise, so it stays out of the PFR sample.',
            'На префлопе соперник идёт олл-ин и покрывает ваш стек. Вы можете сыграть колл или фолд. Это решение входит в выборку VPIP. Повысить ставку нельзя, поэтому в выборку PFR оно не входит.',
          )}
        </p>
        <p className="border-t border-border-subtle pt-4 text-sm">
          {tr(
            'Try the examples on the website. In the app, open Stats → Open Stats to check your own hands.',
            'Разберите примеры на сайте. Чтобы проверить свои руки, в приложении откройте «Статистика → Open Stats».',
          )}
        </p>
      </div>
    </section>
  );
}
