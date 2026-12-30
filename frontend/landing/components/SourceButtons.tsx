import { Github, Play } from 'lucide-react';
import { REPO_URL } from '@/lib/electron';
import { cn } from '@/lib/utils';
import { tr } from '../i18n';

export default function SourceButtons({ centered = false }: { centered?: boolean }) {
  return <div className={cn('flex flex-wrap items-center gap-4 sm:gap-6', centered && 'justify-center')}>
    <a href="#tour" className="brand-cta inline-flex h-12 items-center gap-2 rounded-control bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90">
      <Play size={17} aria-hidden />{tr('Try the replay', 'Открыть раздачу')}
    </a>
    <a href={tr(REPO_URL + '#run-from-source', REPO_URL + '/blob/main/README.ru.md#запуск-из-исходников')}
      target="_blank" rel="noopener noreferrer" className="landing-link text-sm">
      <Github size={17} aria-hidden />{tr('Run from source', 'Запуск из исходников')}
    </a>
  </div>;
}
