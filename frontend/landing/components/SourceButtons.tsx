import { ArrowUpRight, Github } from 'lucide-react';
import { REPO_URL } from '@/lib/electron';
import { cn } from '@/lib/utils';
import { tr } from '../i18n';

export default function SourceButtons({ centered = false }: { centered?: boolean }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-5 gap-y-3', centered && 'justify-center')}>
      <a
        href={tr(`${REPO_URL}#run-from-source`, `${REPO_URL}/blob/main/README.ru.md#запуск-из-исходников`)}
        target="_blank"
        rel="noopener noreferrer"
        className="brand-cta inline-flex h-12 items-center gap-2.5 rounded-control bg-primary px-6 text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Github className="size-5" aria-hidden />
        {tr('Run from source', 'Запуск из исходников')}
      </a>
      <a href="#tour" className="inline-flex items-center gap-1 text-sm font-medium text-highlight hover:underline">
        {tr('Explore the demo', 'Посмотреть демо')} <ArrowUpRight className="size-4" aria-hidden />
      </a>
    </div>
  );
}
