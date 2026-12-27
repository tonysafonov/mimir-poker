import { ArrowUpRight } from 'lucide-react';
import { REPO_URL } from '@/lib/electron';
import { tr } from '../i18n';

const SPEC_URL = `${REPO_URL}/blob/HEAD/docs/specs/H2N-COMPATIBLE-STATS.md`;

export default function StatsSection() {
  return (
    // Keep the original fragment for links to the old comparison.
    <section id="parity" aria-labelledby="stats-title" className="mx-auto grid w-full max-w-6xl items-center gap-10 px-5 sm:px-8 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <h2 id="stats-title" className="brand-title">{tr('See which hands count.', 'Узнайте, какие раздачи входят в стат.')}</h2>
        <p className="brand-lede">
          {tr(
            'Mimir Poker calculates stats from your hand histories. We use Hand2Note 4.1’s General screen as a reference. Results can differ when the trackers count different opportunities or apply different filters.',
            'Mimir Poker заново считает статы по истории раздач. При сверке мы ориентируемся на экран General в Hand2Note 4.1. Если трекеры по-разному учитывают возможности для действия или применяют разные фильтры, цифры могут отличаться.',
          )}
        </p>
        <a href={SPEC_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 self-start text-sm text-highlight hover:underline">
          {tr('Counting rules and past comparisons', 'Правила расчёта и прошлые сверки')} <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
      </div>
      <div className="brand-panel brand-quiet flex flex-col gap-4 p-6">
        <h3 className="text-xl font-semibold tracking-tight">{tr('Why VPIP and PFR can have different samples', 'Почему у VPIP и PFR бывают разные выборки')}</h3>
        <p className="text-muted-foreground">
          {tr(
            'An opponent goes all-in preflop and covers your stack. You can call or fold. That decision counts as an opportunity for VPIP. You can’t raise, so it stays out of the PFR sample.',
            'На префлопе соперник идёт олл-ин и покрывает ваш стек. Вы можете сыграть колл или фолд. Это решение входит в выборку VPIP. Повысить ставку нельзя, поэтому в выборку PFR оно не входит.',
          )}
        </p>
        <p className="border-t border-border-subtle pt-4 text-sm">
          {tr(
            'In Stats, hover over a number to see its definition. Click to review the hands behind it.',
            'На вкладке «Статистика» наведите курсор на число, чтобы увидеть определение. Нажмите, чтобы разобрать раздачи.',
          )}
        </p>
      </div>
    </section>
  );
}
