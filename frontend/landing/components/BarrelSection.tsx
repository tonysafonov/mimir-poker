import { ArrowRight } from 'lucide-react';
import { DOCS_URL, LANG, tr } from '../i18n';

export default function BarrelSection() {
  return (
    <section aria-labelledby="barrel-title" className="mx-auto grid w-full max-w-6xl items-center gap-10 px-5 sm:px-8 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <h2 id="barrel-title" className="brand-title">{tr('Would you fire a third barrel?', 'Поставить третий баррель?')}</h2>
        <p className="brand-lede">{tr(
          'One player asked how often opponents fold on the river after calling twice. Follow the review with your AI assistant over MCP, then replay a decision in Mimir before you see how you played it.',
          'Игрок спросил, как часто соперники фолдят на ривере после двух коллов. Повторите разбор со своим ИИ через MCP, а затем откройте раздачу в Mimir и примите решение вслепую.',
        )}</p>
        <a href={DOCS_URL[LANG] + '#barrels'} className="inline-flex items-center gap-2 self-start font-semibold text-highlight hover:underline">
          {tr('See all five prompts and answers', 'Посмотреть пять запросов и ответов')} <ArrowRight className="size-4" aria-hidden />
        </a>
      </div>
      <div className="brand-panel brand-quiet flex flex-col gap-4 p-6">
        <h3 className="text-xl font-semibold">{tr('River folds in a real player pool', 'Фолды поля на ривере')}</h3>
        <p className="text-muted-foreground">{tr('Turn bet 65–80% of the pot, river bet 70–100%. Only the flop filter changes.',
          'Ставка на тёрне 65–80% банка, на ривере 70–100%. Меняем только фильтр флопа.')}</p>
        {[[30, 3, 6], [35, 18, 24]].map(([upper, folds, bets]) => {
          const rate = folds / bets * 100;
          return <div key={upper}>
            <div className="mb-2 flex flex-wrap justify-between gap-1 tabular-nums">
              <span>{tr('Flop', 'Флоп')} 25–{upper}%</span>
              <strong>{folds} {tr('of', 'из')} {bets} · {rate}%</strong>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-border-subtle" aria-hidden>
              <div className="h-full rounded-full bg-highlight" style={{ width: rate + '%' }} />
            </div>
          </div>;
        })}
        <p className="text-sm text-muted-foreground">{tr(
          'Anonymised NL2–NL10 results. The larger sample includes the first six bets. Even 24 bets leave plenty of uncertainty.',
          'Обезличенные данные NL2–NL10. Первые шесть ставок входят в выборку из 24. Даже этого мало для уверенного прогноза.',
        )}</p>
      </div>
    </section>
  );
}
