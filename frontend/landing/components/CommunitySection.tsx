import { MessageSquare } from 'lucide-react';
import { IconChip, Panel } from '@/components/ui/panel';
import CommunityLinks, { type CommunityLabels } from '@/components/feedback/CommunityLinks';
import { LANDING_ORIGIN } from '@/lib/hand-codec';
import SiteFeedback from './SiteFeedback';
import { tr } from '../i18n';

function siteLabels(): CommunityLabels {
  return {
    'telegram-channel': { title: tr('Telegram channel', 'Канал в Telegram'), hint: tr('Releases and how the numbers are counted', 'Релизы и то, как считаются числа') },
    'telegram-chat': { title: tr('Telegram chat', 'Чат в Telegram'), hint: tr('Questions, answered by players and the developer', 'Вопросы, отвечают игроки и разработчик') },
    discussions: { title: 'GitHub Discussions', hint: tr('Questions and ideas, in English', 'Вопросы и идеи, на английском') },
    issues: { title: 'GitHub Issues', hint: tr('Report bugs with fictional examples only', 'Сообщения об ошибках с вымышленными примерами') },
  };
}

export default function CommunitySection() {
  return (
    <section id="feedback" aria-labelledby="feedback-title" className="scroll-mt-20 border-t border-border-subtle">
      <div className="mx-auto grid w-full max-w-6xl gap-12 px-5 py-24 sm:px-8 lg:grid-cols-12">
        <div className="flex flex-col gap-6 lg:col-span-5">
          <IconChip><MessageSquare aria-hidden /></IconChip>
          <div className="flex flex-col gap-4">
            <h2 id="feedback-title" className="brand-title">{tr('Tell us what is missing.', 'Скажите, чего не хватает.')}</h2>
            <p className="brand-lede">
              {tr(
                'Ask a question in Telegram or report a bug on GitHub. Use fictional examples only. Leave out real hands, databases and personal details.',
                'Задайте вопрос в Telegram или сообщите об ошибке на GitHub. Используйте только вымышленные примеры. Не прикладывайте реальные раздачи, базы и личные данные.',
              )}
            </p>
          </div>
        </div>
        <Panel as="div" padded={false} className="self-start p-6 lg:col-span-7">
          {import.meta.env.VITE_SITE_FEEDBACK === 'true' && window.location.origin === LANDING_ORIGIN && <SiteFeedback />}
          <CommunityLinks labels={siteLabels()} className="-mx-2" />
        </Panel>
      </div>
    </section>
  );
}
