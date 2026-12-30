import { ArrowRight } from 'lucide-react';
import { REPO_URL } from '@/lib/electron';
import { DOCS_URL, LANG, tr } from '../i18n';

export default function MigrationSection() {
  return <section className="landing-width landing-pair" id="migrate">
    <div className="landing-copy">
      <h2 className="brand-title">{tr('Already using a tracker?', 'Уже пользуешься другим трекером?')}</h2>
      <p className="brand-lede">{tr(
        'Point Mimir at your Hand2Note 4 database folder or import hand histories exported from PokerTracker 4 or Holdem Manager 3.',
        'Покажи Mimir папку с базой Hand2Note 4 или загрузи файлы раздач из PokerTracker 4 или Holdem Manager 3. Старую базу не трогаем, дубли пропускаем.',
      )}</p>
      <p className="text-sm text-muted-foreground">PokerStars · 888poker · Winamax · partypoker · WPN ({tr('cash only', 'только кэш')})</p>
      <a className="landing-link" href={DOCS_URL[LANG] + '#import'}>{tr('Import guide', 'Инструкция по переезду')} <ArrowRight size={16} /></a>
      <p className="text-sm text-muted-foreground">{tr('Check your room’s rules before importing. ', 'Перед импортом проверь правила рума. ')}
        <a className="text-highlight hover:underline" href={tr(REPO_URL + '#using-mimir-poker-with-ggpoker', REPO_URL + '/blob/main/README.ru.md#mimir-poker-и-ggpoker')}>
          {tr('GGPoker restrictions', 'Ограничения GGPoker')} ↗
        </a>
      </p>
    </div>
    <div>
      <details className="landing-details">
        <summary>{tr('Is it really free?', 'Это действительно бесплатно?')}</summary>
        <p>{tr('Yes. Mimir is open source. You can review your hands offline without an account, subscription or AI service.',
          'Да. Код открыт, подписки нет. Для разбора раздач не нужны ни аккаунт, ни интернет, ни ИИ.')}</p>
      </details>
      <details className="landing-details">
        <summary>{tr('Is there a HUD?', 'Есть HUD?')}</summary>
        <p>{tr('No. Mimir is for reviewing hands after a session.', 'Пока нет. Mimir сделан для разбора игры после сессии.')}</p>
      </details>
      <details className="landing-details">
        <summary>{tr('What about GGPoker?', 'А что с GGPoker?')}</summary>
        <p>{tr('Do not run Mimir alongside GGPoker. Even with the client closed, do not import or convert GGPoker hands with third-party tools, share hand histories or give others access to PokerCraft data.',
          'Не запускай Mimir вместе с клиентом GGPoker. Даже после закрытия клиента нельзя импортировать или конвертировать раздачи GGPoker сторонними программами, делиться историями раздач или давать другим доступ к данным PokerCraft.')}</p>
      </details>
      <details className="landing-details" id="local">
        <summary>{tr('Where do my hands go?', 'Куда уходят мои раздачи?')}</summary>
        <p>{tr('Mimir stores hands locally. Anyone with a share link can see that hand. Connected AI clients may send answers to their providers. ',
          'Mimir хранит раздачи на компьютере. Если поделишься ссылкой на раздачу, её увидят все, у кого есть ссылка. Подключённые ИИ-клиенты могут отправлять ответы своим провайдерам. ')}
          <a className="text-highlight" href={tr('/privacy.html', '/privacy-ru.html')}>{tr('Privacy details', 'Подробнее')}</a>
        </p>
      </details>
    </div>
  </section>;
}
