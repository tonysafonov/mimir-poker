import { ArrowRight } from 'lucide-react';
import { DOCS_URL, LANG, tr } from '../i18n';

export default function BarrelSection() {
  const docs = DOCS_URL[LANG];
  return <section id="barrel-case" className="landing-width landing-pair">
    <div className="landing-copy">
      <h2 className="brand-title">{tr('Talk to your database', 'С базой теперь можно разговаривать')}</h2>
      <p className="brand-lede">{tr(
        'Connect Codex or Claude to Mimir. Ask about your game, check the answer against your hands and push back if something looks off.',
        'Подключи Codex или Claude к Mimir. Спроси про свою игру, проверь ответ по раздачам. Если что-то не сходится, поспорь.',
      )}</p>
      <a className="landing-link" href={docs + '#barrels'}>{tr('See the third barrel analysis', 'Посмотреть разбор третьего барреля')} <ArrowRight size={16} /></a>
      <p className="text-sm text-muted-foreground">{tr(
        'MCP is off by default. When enabled, local clients can read the whole selected workspace and send results to their providers. ',
        'По умолчанию MCP выключен. После включения локальные клиенты могут читать всю выбранную базу и отправлять результаты своим провайдерам. ',
      )}<a className="text-highlight hover:underline" href={docs + '#mcp'}>{tr('Connection guide', 'Как подключить')}</a></p>
    </div>
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{tr('Translated excerpts from a real NL2–NL10 review · Anonymised', 'Из реального разбора NL2–NL10 · Данные обезличены')}</p>
      <blockquote className="ml-6 rounded-2xl rounded-br-sm bg-primary/15 p-5">
        <strong className="text-sm text-highlight">{tr('Player', 'Игрок')}</strong>
        <p className="mt-1">{tr(
          'but I thought my 27% and 40% were a pool exploit and I could bet bigger for value and bluff cheaply, these are the micros',
          'но я думал что мои 27% и 40% это эскплойт поля и я могу добиртаь жирнее и белфовать за дешево, это же микролимиты',
        )}</p>
      </blockquote>
      <blockquote className="mr-4 border-l-2 border-highlight/50 pl-5">
        <strong className="text-sm text-highlight">Codex</strong>
        <p className="mt-1">{tr(
          'Yes, that’s a reasonable hypothesis for NL10. In my last review I jumped too quickly from predictable sizing to calling it a mistake.',
          'Да, это разумная гипотеза для NL10. В прошлом разборе я слишком быстро перешёл от предсказуемости сайзинга к выводу об ошибке.',
        )}</p>
      </blockquote>
      <details className="landing-details"><summary>{tr('What changed after checking all stakes?', 'А что показала проверка по всем лимитам?')}</summary>
        <blockquote className="mt-3">{tr(
          'I checked the whole NL2–NL10 database through Mimir MCP. After this investigation I’d reconsider my initial recommendation to balance your sizing.',
          'Проверил всю базу NL2–NL10 через Mimir MCP. И после этого исследования я бы пересмотрел свою первоначальную рекомендацию балансировать твои сайзинги.',
        )}</blockquote>
      </details>
    </div>
  </section>;
}
