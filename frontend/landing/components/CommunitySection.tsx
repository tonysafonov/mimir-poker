import { Github, Send } from 'lucide-react';
import mascot from '@/assets/brand/mimir-mascot.webp';
import { TELEGRAM_CHANNEL_URL } from '@/lib/community';
import { REPO_URL } from '@/lib/electron';
import { LANDING_ORIGIN } from '@/lib/hand-codec';
import SiteFeedback from './SiteFeedback';
import { tr } from '../i18n';

export default function CommunitySection() {
  return <section id="feedback" className="landing-width">
    <div className="mx-auto max-w-2xl">
      <img className="float-right ml-4 size-20 object-contain sm:size-28" src={mascot} alt="" loading="lazy" />
      <h2 className="brand-title">{tr('Why I built this', 'Зачем я вообще это сделал')}</h2>
      <div className="mt-6 space-y-4 text-lg text-muted-foreground">
        <p>{tr('Hi, I’m Anton. I play poker and write code.', 'Привет, я Антон. Играю в покер и пишу код.')}</p>
        <p>{tr('I wanted to poke around my database, test a couple of ideas about the player pool and try reviewing hands with AI.',
          'Как-то захотелось поковыряться в своей базе, проверить пару гипотез про поле и попробовать разобрать раздачи вместе с ИИ.')}</p>
        <p>{tr('So I built a poker tracker.', 'В итоге написал покерный трекер.')}</p>
        <p>{tr('I got a little carried away.', 'С тех пор немного увлёкся.')}</p>
        <p>{tr('The code is on GitHub. I write about building Mimir and my poker experiments on Telegram.',
          'Весь код на GitHub. Про разработку и эксперименты с покером пишу в Telegram.')}</p>
      </div>
      <div className="mt-6 flex flex-wrap gap-6">
        <a className="landing-link" href={REPO_URL}><Github size={18} />GitHub</a>
        {TELEGRAM_CHANNEL_URL && <a className="landing-link" href={TELEGRAM_CHANNEL_URL}><Send size={18} />Telegram</a>}
      </div>
      {import.meta.env.VITE_SITE_FEEDBACK === 'true' && window.location.origin === LANDING_ORIGIN && <SiteFeedback />}
    </div>
  </section>;
}
