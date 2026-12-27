import FeedbackForm from '@/components/feedback/FeedbackForm';
import { LANG, tr } from '../i18n';

export default function SiteFeedback() {
  const invalid = tr('Please check the form or use a link below.', 'Проверьте форму или воспользуйтесь ссылками ниже.');
  const unavailable = tr('Delivery failed. Your draft is here. Try again or use a link below.', 'Отправить не удалось. Текст остался в форме. Повторите попытку или воспользуйтесь ссылками ниже.');
  return (
    <div className="mb-4 border-b border-border-subtle pb-6">
      <p className="mb-4 text-sm text-muted-foreground">
        {tr('Send a message to the developer via Telegram.', 'Сообщение придёт разработчику в Telegram.')}{' '}
        <a className="underline" href={tr('/privacy.html#feedback', '/privacy-ru.html#feedback')} target="_blank" rel="noopener noreferrer">
          {tr('What gets sent?', 'Какие данные отправляются?')}
        </a>
      </p>
      <FeedbackForm source="site" lang={LANG} tech={null} copy={{
        message: tr('Your feedback', 'Ваш отзыв'),
        messagePlaceholder: tr('Describe a problem or suggest a change. Use fictional examples only.', 'Опишите проблему или предложите улучшение. Используйте только вымышленные примеры.'),
        email: tr('Email for a reply (optional)', 'Email для ответа (необязательно)'),
        emailHint: tr('Only for a reply to this message.', 'Только для ответа на это сообщение.'),
        send: tr('Send feedback', 'Отправить отзыв'),
        sending: tr('Sending…', 'Отправляем…'),
        sentTitle: tr('Thank you for your feedback!', 'Спасибо за отзыв!'),
        sentBody: tr('Your message was sent.', 'Сообщение отправлено.'),
        sendAnother: tr('Write another', 'Написать ещё'),
        problems: {
          message_short: tr('Write at least 3 characters.', 'Введите хотя бы 3 символа.'),
          message_long: tr('Use up to 4,000 characters.', 'Ограничьте текст 4 000 символами.'),
          email: tr('Check the email address.', 'Проверьте адрес почты.'),
        },
        errors: {
          invalid, forbidden: invalid, unavailable, network: unavailable,
          rate_limited: tr('Try again in a few minutes.', 'Повторите попытку через несколько минут.'),
          too_soon: tr('Wait a few seconds and try again.', 'Подождите несколько секунд и повторите попытку.'),
        },
      }} />
    </div>
  );
}
