/** @jsxRuntime classic */
import * as React from 'react';
import type { Chapter, Guide } from './guide';

export function training({ t, file }: Guide): Chapter {
  return {
    title: t('Study and practice', 'Анализ и тренировка'),
    topics: [
      {
        id: 'study', title: t('Why did I fold more often?', 'Почему я стал чаще фолдить?'),
        body: <>
          <p>{t('Start with the 700-hand study in the local app. The big blind (BB) faces an open by the button (BTN) or small blind (SB). You will compare January 2025 (A) with February (B).',
            'Откройте учебный пример на 700 раздач в локальном приложении. Большой блайнд (BB) отвечает на открытие баттона (BTN) или малого блайнда (SB). Сравним январь 2025 года (A) с февралём (B).')}</p>
          <ol>
            <li>{t('In an empty database choose Focus → Study a fictional example. Already have hands? Open Study & practice → Create a database for the example. Check the database name and confirm Import fictional study hands here.',
              'В пустой базе выберите «Фокус → Разобрать учебный пример». Если раздачи уже есть, откройте «Анализ и тренировка → Создать базу для примера». Проверьте имя базы и нажмите «Загрузить сюда учебные раздачи».')}</li>
            <li>{t('Select Fold. To return later choose Study & practice → Use example periods. Compare the total with the two rows below it.',
              'Выберите «Фолд». Позже вернуться к сравнению можно через «Анализ и тренировка → Взять периоды из примера». Сравните итог и две строки под ним.')}</li>
          </ol>
          <table>
            <thead><tr><th scope="col">{t('Opener', 'Открытие')}</th><th scope="col">{t('A · folds', 'A · фолды')}</th><th scope="col">{t('B · folds', 'B · фолды')}</th></tr></thead>
            <tbody>
              <tr><th scope="row">{t('All', 'Все')}</th><td>90/200 · 45%</td><td>110/200 · 55%</td></tr>
              <tr><th scope="row">BTN</th><td>30/50 · 60%</td><td>90/150 · 60%</td></tr>
              <tr><th scope="row">SB</th><td>60/150 · 40%</td><td>20/50 · 40%</td></tr>
            </tbody>
          </table>
          <p><strong>{t('The total rose by 10 percentage points.', 'Общая частота выросла на 10 процентных пунктов.')}</strong> {t(
            'Against each opener the rate stayed the same. BTN’s share of opportunities went from 25% to 75%. Apply the old rates to the new counts and you get exactly 150 × 0.60 + 50 × 0.40 = 110 folds. The change in opponents’ positions explains the entire gap in this sample.',
            'Против каждой позиции частота осталась прежней. Доля открытий BTN выросла с 25% до 75%. Если применить прежние частоты к новым выборкам, получится ровно 150 × 0.60 + 50 × 0.40 = 110 фолдов. Изменение состава выборки полностью объясняет разницу.')}</p>
          <p>{t('Under BTN in B choose Review decisions. All opportunities gives 150 decisions, Cases only gives 90 folds. Use Pin and compare to hold one decision beside another. Check cards, effective stacks and opening sizes. These review answers are temporary.',
            'В строке BTN за период B нажмите «Разобрать решения». «Все возможности» покажут 150 решений, «Только это действие» — 90 фолдов. Нажмите «Закрепить и сравнить» и сопоставьте карты, эффективные стеки и размеры открытия в двух раздачах. Ответы при таком просмотре временные.')}</p>
          <h3>{t('Which decisions count?', 'Какие решения входят в выборку?')}</h3>
          <p>{t('BTN opens and SB folds. The BB response counts. If SB calls or raises, it drops out. Fold, call and re-raise use the same denominator, even facing a covering shove. A 95% Wilson interval describes the uncertainty in one rate. Small samples can produce wide intervals.',
            'BTN открылся, SB сфолдил — ответ BB учитывается. Если SB сделал колл или рейз, ответ BB уже не войдёт. Знаменатель для фолда, колла и ререйза общий, даже против покрывающего олл-ина. 95%-й интервал Уилсона описывает неопределённость отдельной частоты. На малой выборке он может быть широким.')}</p>
        </>,
      },
      {
        id: 'practice', title: t('First exercise and repeat queue', 'Первая тренировка и повтор'),
        body: <>
          <ol>
            <li>{t('In the ', 'В ')}<a href="#study">{t('700-hand study', 'примере на 700 раздач')}</a>
              {t(' open the BTN decisions in B. Choose Practise all opportunities. Even if you were looking at folds, the exercise draws from all matching decisions with known cards, without repeats within the draw.',
                ' откройте решения против BTN за период B. Нажмите «Тренировать все возможности». Даже если вы смотрели только фолды, упражнение случайно выберет разные решения из всех подходящих раздач с известными картами.')}</li>
            <li>{t('Leave the chart empty. Choose three decisions, ask “Would my choice change against a larger open?” and set a goal such as “Name the effective stack before I answer.” Choose Save and practise.',
              'Оставьте чарт пустым. Выберите три решения и вопрос «Изменится ли мой выбор против более крупного открытия?». Укажите цель, например «Перед ответом назову эффективный стек». Нажмите «Сохранить и начать».')}</li>
            <li>{t('Answer before revealing the recorded play. Write down your reasoning if useful. Unsure reveals the action and queues the decision for review. Skip keeps it unanswered. A different choice from the original play carries no grade.',
              'Ответьте до показа сыгранного действия. При желании запишите рассуждения. «Не уверен» покажет действие и добавит решение в очередь на повтор. «Пропустить» оставит решение без ответа. Если выбор отличается от сыгранного, оценки за это нет.')}</li>
            <li>{t('Choose Pause exercise → Review again. After restarting, open the same database and go to Study & practice → Saved exercises. Continue opens unanswered decisions. Review again returns to flagged ones. Your latest answer sets the flag and the journal keeps previous attempts.',
              'Нажмите «Прервать упражнение → Повторить». После перезапуска откройте ту же базу и перейдите в «Анализ и тренировка → Мои упражнения». «Продолжить» откроет решения без ответа, «Повторить» — отмеченные для повтора. Метка зависит от последнего ответа, прежние попытки остаются в журнале.')}</li>
          </ol>
          <h3>{t('Use your own hands', 'На своих раздачах')}</h3>
          <p>{t('From cash Focus, Stats, Spots or Spot Review open Study & practice. Choose one hero account, room and stake in six-max cash. Set two complete local poker-day ranges with A ending before B starts. Check the configured start hour and approve any omitted filters. The global filter stays unchanged.',
            'В кэше откройте «Анализ и тренировка» из «Фокуса», «Статистики», «Спотов» или разбора спота. Выберите один аккаунт героя, рум и лимит для кэша 6-max. Укажите два периода из полных местных игровых дней. A должен закончиться до начала B. Проверьте час начала дня и подтвердите отключение лишних фильтров. Общий фильтр сохранится.')}</p>
          <p>{t('You can practise entering an unopened pot before the BB (RFI) or responding directly to one open. Postflop and tournament exercises are unavailable. Tournament Focus opens Spot Review with your stack selection.',
            'Можно тренировать первый вход в неоткрытый банк до BB (RFI) и прямой ответ на одно открытие. Упражнений по постфлопу и турнирам нет. В турнирах «Фокус» открывает разбор спота с выбранным стеком.')}</p>
          <p>{t('A saved spot follows current filters. The exercise keeps its exact dates, chart and queue. Since checkpoint uses complete days after the checkpoint. If a decision disappears or changes, create a fresh exercise. Missing hands are never silently replaced.',
            'Сохранённый спот зависит от текущих фильтров. Упражнение хранит точные даты, чарт и очередь. «С чекпойнта» берёт полные дни после отметки. Если решение исчезло или изменилось, создайте новое упражнение. Пропавшие раздачи автоматически не заменяются.')}</p>
        </>,
      },
      {
        id: 'charts', title: t('Practise with a chart', 'Тренировка с чартом'),
        body: <>
          <p>{t('Prepare the same BB vs BTN exercise in B. Under Strategy chart choose Download example format, then Import your chart and pick that JSON. The two illustrative cells cover 11 of 150 opportunities. Their weights are arbitrary. Click a cell to see fold, call and raise separately. The matrix displays the raise weight.',
            'Снова подготовьте упражнение BB против BTN в периоде B. В «Чарте стратегии» нажмите «Скачать пример формата», затем «Импортировать свой чарт» и выберите этот JSON. Две учебные ячейки покрывают 11 из 150 возможностей. Веса условные. В матрице показан вес рейза, по клику на ячейку видны веса фолда, колла и рейза.')}</p>
          <ul>
            <li>{t('For each hand class, enter all three weights from 0 to 1 with a sum of 1. An omitted class has no strategy. A positive raise weight requires the option to raise.',
              'Для каждой руки задайте три веса от 0 до 1 с суммой 1. Пропущенная рука останется без стратегии. Положительный вес рейза требует возможности повысить.')}</li>
            <li>{t('Match the spot, positions and opening size in bb. Stack limits include both endpoints and use the smaller starting stack of the two players. For RFI use your starting stack and null for opener and open_bb.',
              'Проверьте спот, позиции и размер открытия в bb. Границы стека включены, берётся меньший из двух стартовых стеков. Для RFI используется ваш стартовый стек, а в opener и open_bb укажите null.')}</li>
            <li>{t('Check exclusions before saving. If a new chart fails validation the previous one stays active. Choose Remove chart to practise without it. After answering, compare your choice, the recorded action and the chart weights separately.',
              'Проверьте исключения до сохранения. Если новый чарт не прошёл проверку, прежний останется активным. Для тренировки без него нажмите «Убрать чарт». После ответа отдельно сравните свой выбор, сыгранное действие и веса чарта.')}</li>
          </ul>
        </>,
      },
      {
        id: 'coach', title: t('Coach assignments', 'Задания тренера'),
        body: <>
          <p>{t('Open Coach assignment while preparing an exercise. Pick one situation, 1–30 decisions and a question of up to 500 characters. For example, ask for three BB vs BTN decisions and one reason to change the call for each. Use Preview export to remove identifying details before saving.',
            'При подготовке упражнения откройте «Задание тренера». Задайте одну ситуацию, от 1 до 30 решений и вопрос до 500 символов. Например, попросите разобрать три решения BB против BTN и в каждом назвать одну причину отказаться от колла. Нажмите «Проверить перед экспортом» и уберите личные сведения из текста.')}</p>
          <p>{t('The student chooses Preview assignment file → Use this assignment and selects a player and dates locally. Only the rule, count and question travel. No hands, answers or charts go back automatically. Both assignment and chart JSON files have a 128 KB limit. See the ',
            'Ученик выбирает «Просмотреть файл задания → Использовать задание», затем игрока и даты на своём компьютере. В файл входят только правило, число решений и вопрос. Раздачи, ответы и чарты автоматически не отправляются. Лимит JSON для задания и чарта — 128 КБ. См. ')}
            <a href={file('docs/specs/STUDY.md')}>{t('example files', 'примеры файлов')}</a>.</p>
          <aside>{t('Before sharing a screen, enable Presentation mode. Check free text and chart labels yourself. Show cards reveals the current hand. Stop screen sharing before leaving the study or turning this mode off.',
            'Перед демонстрацией экрана включите «Режим презентации». Сами проверьте текст вопросов и названия чартов. «Показать карты» откроет текущую руку. Остановите показ экрана до выхода из разбора или выключения режима.')}</aside>
        </>,
      },
    ],
  };
}
