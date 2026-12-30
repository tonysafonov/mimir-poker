/** @jsxRuntime classic */
import * as React from 'react';
import type { Guide } from './guide';
import { Prompt } from './Prompt';

export function BarrelCase({ t }: Pick<Guide, 't'>) {
  const answer = t('Example answer', 'Пример ответа');
  return <>
    <p className="lead">{t(
      'A player bets small with air to pick up the pot cheaply. After two calls, does the player give up too often on the river?',
      'Игрок ставит мало с воздухом, чтобы дёшево забрать банк. Не слишком ли часто он сдаётся на ривере после двух коллов?',
    )}</p>
    <p>{t('These are condensed examples from an anonymised review of real NL2–NL10 cash hands. The final quiz illustrates how to continue. ',
      'Примеры основаны на реальном разборе кэш-раздач NL2–NL10. Ответы сокращены, данные обезличены. Последний шаг показывает, как продолжить разбор в реплеере. ')}
      <a href="#mcp">{t('Connect your assistant', 'Подключите помощника')}</a>
      {t(' and send the prompts in order in one chat. Adjust the stakes to your database. All sizes are percentages of the pot.',
        ' и отправляйте запросы по очереди в одном чате. Замените лимиты на свои. Все размеры ставок указаны в процентах банка.')}</p>

    <h3>{t('1. How often do I bet small?', '1. Как часто я ставлю мало?')}</h3>
    <Prompt t={t}>{t(
      'Connect to Mimir and check the schema. Confirm my account and room. At NL10 six-max, take BTN opens called only by BB, then a BB check. Compare my BTN decisions with other players’ decisions, excluding me from both seats in the pool sample. How often does BTN bet 25–35% of the pot? Include checks in the denominator.',
      'Подключись к Mimir и проверь схему. Уточни мой аккаунт и рум. На NL10 за столами 6-max найди открытия BTN, где только BB коллирует и чекает флоп. Как часто я ставлю 25–35% банка на BTN? Сравни с полем, исключив из него руки со мной на любой из этих позиций. Включи чеки в число возможностей.',
    )}</Prompt>
    <details open><summary>{answer}</summary><p>{t(
      'You chose this size in 39.0% of 421 decisions. Other players chose it in 27.0% of 1,210 decisions. That 12-point gap raised a question. How often does the smaller bet actually win the pot right away?',
      'У тебя была 421 возможность поставить, у поля — 1 210. Ты выбрал этот размер в 39.0% случаев, поле — в 27.0%. Разница в 12 процентных пунктов. Как часто маленькая ставка сразу забирает банк?',
    )}</p></details>

    <h3>{t('2. Does a bigger bet buy more folds?', '2. Как меняется частота фолда с размером ставки?')}</h3>
    <Prompt t={t}>{t(
      'Expand to all positions at NL2, NL5 and NL10. Keep heads-up flops after one preflop raise and one call. Exclude flops where I played from the pool sample. Compare folds to the first c-bet for two effective sizes, 25% to under 30% and 45% to under 55%. Show sample sizes. What could explain the difference?',
      'Расширь выборку до всех позиций на NL2, NL5 и NL10. Оставь флопы один на один после одного рейза и одного колла префлоп. Исключи из поля флопы с моим участием. Сравни фолды на контбет при эффективной ставке от 25% до 30% и от 45% до 55%, не включая верхние границы. Покажи объём выборок. Чем может объясняться разница?',
    )}</Prompt>
    <details><summary>{answer}</summary><p>{t(
      'Opponents folded to 34.7% of 570 smaller bets and 42.8% of 2,194 larger bets. Players may bet bigger on different boards or against different opponents. We cannot tell what changing the size on the same hand would have done.',
      'На меньшую ставку соперники фолдили в 34.7% случаев из 570, на большую — в 42.8% из 2 194. Игроки могли ставить крупнее на других досках или против других соперников. Мы не знаем, как сработал бы другой размер в той же раздаче.',
    )}</p></details>

    <h3>{t('3. Who bets again after a call?', '3. Кто продолжает после колла?')}</h3>
    <Prompt t={t}>{t(
      'Keep all positions and stakes. After a 25–35% flop c-bet inclusive and a call, count turn betting opportunities, second barrels and folds to those bets. Separate my hands as the aggressor from the pool. Exclude leads into the aggressor from opportunities.',
      'Сохрани все позиции и лимиты. После контбета 25–35% включительно и колла посчитай возможности поставить на тёрне, вторые баррели и фолды на них. Отдельно покажи меня как агрессора и поле. Исключи из возможностей случаи, когда соперник поставил первым.',
    )}</Prompt>
    <details><summary>{answer}</summary><p>{t(
      'You bet 306 times in 582 opportunities (52.6%). The pool bet 713 times in 1,462 (48.8%). Once you bet, opponents folded 135/306 times (44.1%). Against the pool they folded 317/713 times (44.5%).',
      'Ты поставил 306 раз из 582 возможностей (52.6%), поле — 713 из 1 462 (48.8%). На твои ставки соперники сфолдили 135 раз из 306 (44.1%), на ставки поля — 317 из 713 (44.5%).',
    )}</p></details>

    <h3>{t('4. How reliable is the river read?', '4. Насколько надёжен вывод о ривере?')}</h3>
    <Prompt t={t}>{t(
      'Follow a 25–30% flop bet and a 65–80% turn bet, both called. Count my river opportunities, checks and bets. Separately, how often does the pool fold to a 70–100% third barrel in hands without me on the flop? Widen only the flop range to 25–35% and rerun. Show counts and keep the overlapping samples separate.',
      'Найди раздачи, где соперник уравнял сначала ставку 25–30% на флопе, затем 65–80% на тёрне. Посчитай мои возможности, чеки и ставки на ривере. Отдельно в раздачах без меня на флопе проверь, как часто поле фолдит на третий баррель 70–100%. Расширь только фильтр флопа до 25–35% и повтори. Покажи числа, не складывай пересекающиеся выборки.',
    )}</Prompt>
    <details open><summary>{answer}</summary>
      <p>{t('In the narrower line you had 63 river decisions. You checked 39 times and bet 24 times (38.1%). Here is how other players responded to a third barrel in the separate pool sample.',
        'В узкой линии у тебя было 63 решения на ривере. Ты сыграл чек 39 раз и поставил 24 раза (38.1%). Вот как соперники реагировали на третий баррель в отдельной выборке поля.')}</p>
      <table>
        <thead><tr><th>{t('Flop bet', 'Флоп')}</th><th>{t('Folds / bets', 'Фолды / ставки')}</th><th>{t('Fold rate', 'Фолд')}</th></tr></thead>
        <tbody>
          <tr><td>25–30%</td><td>3 / 6</td><td>50%</td></tr>
          <tr><td>25–35%</td><td>18 / 24</td><td>75%</td></tr>
        </tbody>
      </table>
      <p>{t('Those 24 pool bets include the first six. They are separate from your 24 bets. Neither sample tells us how often opponents would have folded in the 39 hands you checked.',
        'В 24 ставки поля входят первые шесть. С твоими 24 ставками совпало только число. По этим данным нельзя узнать, сколько фолдов ты получил бы в тех 39 раздачах, где сыграл чек.')}</p>
    </details>

    <h3>{t('5. Try the decision blind', '5. Прими решение вслепую')}</h3>
    <Prompt t={t}>{t(
      'From my river opportunities after 25–30% and 65–80%, choose up to three decisions with known hole cards, regardless of my action, showdown or result. Fetch only hand_id and action_index. Open one at a time with show in quiz mode, passing action_index as before_action. Ask for my play and reasoning, then wait. After I answer, discuss blockers and reveal my recorded action.',
      'Из моих решений на ривере после ставок 25–30% и 65–80% выбери до трёх с известными картами героя. Не отбирай по моему действию, шоудауну или результату. Запроси только hand_id и action_index. Открывай по одной через show в режиме quiz, передавая action_index в before_action. Спроси, как я сыграю и почему, и дождись ответа. Затем обсуди блокеры и покажи сыгранное действие.',
    )}</Prompt>
    <details><summary>{t('Example coaching question', 'Пример вопроса тренера')}</summary><p>{t(
      'You have been called twice. Would you check or bet here? If you bet, what size would you choose, which better hands might fold and which of those hands do you block?',
      'Соперник дважды заколлировал. Ты сыграешь чек или поставишь? Если поставишь, то сколько? Какие руки сильнее твоей могут сфолдить и какие из них ты блокируешь?',
    )}</p></details>
  </>;
}
