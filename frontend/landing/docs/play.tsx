/** @jsxRuntime classic */
import * as React from 'react';
import type { Chapter, Guide } from './guide';

export function gettingStarted({ t, source, demo }: Guide): Chapter {
  return {
    title: t('Getting started', 'Начало работы'),
    topics: [
      {
        id: 'start', title: t('Choose a sample', 'Какой пример открыть'),
        body: <>
          <p>{t('Mimir Poker is a local tracker for reviewing completed sessions. You can work offline without an account or an assistant. There is no live HUD.',
            'Mimir Poker помогает разбирать сыгранные сессии на своём компьютере. Для работы не нужны аккаунт, интернет или помощник. HUD для игры за столом нет.')}</p>
          <ul>
            <li><a href={demo}>{t('Open Stats in the browser', 'Открыть «Статистику» в браузере')}</a>
              {t(' · 20,000 fictional hands. Click a 3-Bet value. The four demo screens use recorded answers. Some filters use the nearest recording and changes reset on reload.',
                ' · 20 000 вымышленных раздач. Нажмите на значение 3-Bet. Четыре экрана демо показывают заранее записанные ответы. Для некоторых фильтров берётся ближайший вариант, при перезагрузке изменения сбрасываются.')}</li>
            <li><a href="#install">{t('Run the app', 'Запустить приложение')}</a>
              {t(' · 2,000 fictional hands. On the welcome screen choose Use sample data. A separate database opens. Try marking a hand in Review, then find it in Hands.',
                ' · 2 000 вымышленных раздач. На первом экране нажмите «Взять тестовые данные». Откроется отдельная база. Отметьте раздачу в «Разборе» и найдите её в «Раздачах».')}</li>
            <li><a href="#study">{t('Practise defending the big blind', 'Потренировать защиту большого блайнда')}</a>
              {t(' · 700 fictional hands. Start in Focus with an empty database. Use this example to try a chart, a coach assignment or MCP.',
                ' · 700 вымышленных раздач. Начните с «Фокуса» в пустой базе. На этом примере можно проверить чарт, задание тренера и MCP.')}</li>
          </ul>
        </>,
      },
      {
        id: 'install', title: t('Run from source', 'Запуск из исходников'),
        body: <>
          <p>{t('This alpha is available as source code. Download and unpack the ', 'Альфа-версия доступна в исходниках. Скачайте и распакуйте ')}
            <a href={source}>{t('project on GitHub', 'проект с GitHub')}</a>
            {t(' (Code → Download ZIP) or clone it. Open a terminal in the folder containing Makefile and package.json. Install Node.js 24.15 or newer within 24.x, npm and ',
              ' (Code → Download ZIP) или клонируйте репозиторий. Откройте терминал в папке с Makefile и package.json. Установите Node.js 24.15 или новее в серии 24.x, npm и ')}
            <a href="https://docs.astral.sh/uv/">uv</a>{t(' with Python 3.12.', ' с Python 3.12.')}</p>
          <aside>{t('Start with an empty data folder. Opening an older database can convert it to a format older clients cannot read. ', 'Начните с пустой папки для данных. При запуске старая база может перейти на формат, который прежние версии уже не прочитают. ')}
            <a href="#backup">{t('Back up before upgrading', 'Сначала сделайте резервную копию')}</a>.</aside>
          <h3>macOS / Linux</h3>
          <p>{t('Use Make and a POSIX shell. Setup installs dependencies in the project.', 'Понадобятся Make и оболочка POSIX. Первая команда установит зависимости проекта.')}</p>
          <pre><code>{'make setup\nexport OHM_DATA_DIR="$PWD/data/alpha-sample"\nmake dev'}</code></pre>
          <h3>Windows PowerShell</h3>
          <pre><code>{String.raw`uv venv --python 3.12 --allow-existing backend\.venv
uv pip install --python backend\.venv\Scripts\python.exe -r backend\requirements-build.lock -r backend\requirements-dev.txt
npm.cmd ci --prefix frontend
npm.cmd ci
$env:OHM_DATA_DIR = Join-Path $PWD 'data\alpha-sample'
node scripts/dev.mjs`}</code></pre>
          <p>{t('Open ', 'Откройте ')}<a href="http://localhost:4242">localhost:4242</a>
            {t('. Keep both servers local. The API has no user login. Press Ctrl+C in the terminal to stop. In each new terminal repeat the OHM_DATA_DIR line and the last command. Without this variable, development uses data/poker.duckdb.',
              '. Оба сервера должны оставаться локальными. В API нет авторизации пользователя. Для остановки нажмите Ctrl+C в терминале. В каждом новом терминале повторите строку с OHM_DATA_DIR и последнюю команду. Без переменной при разработке откроется data/poker.duckdb.')}</p>
          <p>{t('For a desktop window during development, replace the last command with ', 'Чтобы открыть окно приложения в режиме разработки, замените последнюю команду на ')}
            <code>make electron-dev</code>{t(' or, on Windows, ', ' или, в Windows, на ')}<code>node scripts/dev.mjs --electron</code>.</p>
        </>,
      },
      {
        id: 'desktop', title: t('Desktop build for MCP', 'Сборка приложения для MCP'),
        body: <>
          <p>{t('The browser and development window support local practice. Connecting a client needs a packaged copy. After setup, stop the development servers and run the command for your operating system in the project root.',
            'В браузере и окне разработки можно тренироваться. Для подключения клиента понадобится собранное приложение. После установки зависимостей остановите серверы разработки и выполните в корне проекта команду для вашей ОС.')}</p>
          <ul>
            <li>macOS <code>npm run dist:mac</code></li>
            <li>Windows <code>npm.cmd run dist:win</code></li>
            <li>Linux <code>npm run dist:linux</code></li>
          </ul>
          <p>{t('Look in release/. On macOS copy the app out of the disk image before starting it. On Windows install the build. On Linux start the unpacked app in release/linux-unpacked/ or extract the AppImage once and run squashfs-root/AppRun. A mounted AppImage has a temporary path and cannot connect clients.',
            'Результат появится в release/. На macOS перед запуском скопируйте приложение из образа диска. На Windows установите сборку. На Linux запустите приложение из release/linux-unpacked/ или один раз распакуйте AppImage и запускайте squashfs-root/AppRun. У смонтированного AppImage путь временный, подключение клиентов недоступно.')}</p>
          <p>{t('Keep the whole installation in place. The packaged app uses a separate data folder. Open the fictional study again there before ', 'Оставьте все файлы приложения на месте. У сборки отдельная папка данных. Снова откройте в ней учебный пример перед ')}
            <a href="#mcp">{t('connecting a client', 'подключением клиента')}</a>.</p>
        </>,
      },
      {
        id: 'import', title: t('Import hands and summaries', 'Импорт раздач и саммари'),
        body: <>
          <aside>{t('Check each room’s rules first. Keep Mimir Poker closed while GGPoker is running. Even with the client closed, do not use Mimir Poker to import or convert GGPoker or PokerCraft histories. Do not share their hands or results, including with assistants. ',
            'Сначала проверьте правила своего рума. Не запускайте Mimir Poker вместе с GGPoker. Даже при закрытом клиенте не импортируйте и не конвертируйте через Mimir Poker раздачи GGPoker или PokerCraft. Не передавайте эти раздачи и результаты другим людям и помощникам. ')}
            <a href="https://ggpoker.com/network/security-ecology-policy/">{t('Room policy', 'Правила рума')} §§ 7.2–7.3</a></aside>
          <ol>
            <li>{t('In Data, create or select a database separate from the examples. Keep your original files. Try one small session first.',
              'В «Данных» создайте или выберите базу отдельно от примеров. Сохраните исходные файлы. Для начала возьмите одну небольшую сессию.')}</li>
            <li>{t('Choose Import → Files for original .txt histories or .zip archives. You can also drop them into the window. Import supported tournament summaries the same way to add finishing places and payouts.',
              'В разделе «Импорт → Файлы» выберите исходные истории в .txt или архивах .zip. Их можно перетащить в окно. Тем же способом загрузите поддерживаемые турнирные саммари с местами и выплатами.')}</li>
            <li>{t('Check new hands, duplicates and errors separately. Switch between Cash and Tournaments, select your player and open Review. Compare the session and one hand with the original text.',
              'Отдельно проверьте новые раздачи, дубликаты и ошибки. Выберите кэш или турниры, укажите игрока и откройте «Разбор». Сверьте сессию и одну раздачу с исходным текстом.')}</li>
          </ol>
          <table>
            <thead><tr><th>{t('Room', 'Рум')}</th><th>{t('Cash', 'Кэш')}</th><th>{t('Tournaments', 'Турниры')}</th><th>{t('Summaries', 'Саммари')}</th></tr></thead>
            <tbody>{[['PokerStars, 888poker, Winamax', true, true], ['partypoker', true, false], ['WPN', false, false]].map(([room, tournaments, summaries]) =>
              <tr key={String(room)}><th scope="row">{room}</th><td>{t('Yes', 'Да')}</td><td>{tournaments ? t('Yes', 'Да') : t('No', 'Нет')}</td><td>{summaries ? t('Yes', 'Да') : t('No', 'Нет')}</td></tr>)}</tbody>
          </table>
          <h3>{t('Folders and other trackers', 'Папки и другие трекеры')}</h3>
          <p>{t('Use Import → Folder for a batch. To watch a folder, review its path under Data → Auto import. Archiving moves processed files. Leave it off if you need the originals in place.',
            'Для разовой загрузки выберите «Импорт → Папка». Для слежения за папкой проверьте путь в «Данные → Автоимпорт». Архивация перемещает обработанные файлы. Оставьте её выключенной, если оригиналы должны остаться на месте.')}</p>
          <p>{t('Import → Hand2Note 4 reads your own database in read-only mode if it retains the original histories. Mimir recalculates the stats. Import summaries separately. Hand2Note 3 and vendor databases are unsupported. For PokerTracker 4 and Holdem Manager 3 export .txt files first.',
            'В разделе «Импорт → Hand2Note 4» выберите собственную базу с исходными историями. Mimir только читает её и сам считает статы. Саммари загрузите отдельно. Hand2Note 3 и покупные базы не поддерживаются. Из PokerTracker 4 и Holdem Manager 3 сначала экспортируйте истории в .txt.')}</p>
        </>,
      },
    ],
  };
}

export function review({ t, ru, file, demo }: Guide): Chapter {
  return {
    title: t('Review your play', 'Разбор игры'),
    topics: [
      {
        id: 'review', title: t('Sessions and filters', 'Сессии и фильтры'),
        body: <>
          <p>{t('Home shows the selected player’s career. Open Review to see the newest matching session. Pick another day or choose All sessions for a summary. Compare the graph with individual pots before attributing a swing to a change in play.',
            'На «Главной» видна карьера выбранного игрока. «Разбор» открывает последнюю подходящую сессию. Выберите другой день или «Все сессии» для сводки. Прежде чем связывать скачок графика с изменением игры, посмотрите отдельные банки.')}</p>
          <figure>
            <a href={'/demo.html?screen=/review' + (ru ? '&lang=ru' : '')}>
              <img src={ru ? '/demo/review-ru.webp' : '/demo/review.webp'} loading="lazy" width="1440" height="900"
                alt={t('Review a fictional session in the demo', 'Разобрать учебную сессию в демо')} />
            </a>
            <figcaption>{t('Open Review in the demo. Compare a large change on the graph with the hands in that session.',
              'Откройте «Разбор» в демо. Сопоставьте крупный скачок на графике с раздачами той же сессии.')}</figcaption>
          </figure>
          <p>{t('To take this session into Stats, choose Keep this session first. Otherwise leaving Review through the sidebar clears the session. Direct links to its hands or spots carry it with them.',
            'Чтобы посмотреть статы этой сессии, сначала нажмите «Закрепить сессию». Иначе при переходе через боковое меню выбор сессии сбросится. Прямые ссылки на раздачи или споты сессии сохраняют её.')}</p>
          <p>{t('Read the hand count above the report. Check player, dates, stakes, format and situation. The bar names filters a screen leaves out. Reset clears restrictions while keeping the player and session type. Comparison adds another value without narrowing the sample.',
            'Посмотрите на число раздач над отчётом. Проверьте игрока, даты, лимиты, формат и ситуацию. Панель подскажет, какие фильтры экран пропустил. Сброс снимает ограничения, сохраняя игрока и тип сессий. Сравнение добавляет второе значение и не сужает выборку.')}</p>
        </>,
      },
      {
        id: 'stats', title: t('Stats and opportunities', 'Статистика и возможности'),
        body: <>
          <p>{t('In Stats choose a 3-Bet value. Read the action count and its opportunities. Three raises in 25 eligible decisions give 12%, even in a session of 500 hands. A dash means no opportunities. Zero means you had a chance and never took it.',
            'В «Статистике» нажмите на значение 3-Bet. Проверьте число действий и возможностей. Три рейза в 25 подходящих ситуациях дают 12%, даже если за сессию сыграно 500 раздач. Прочерк означает, что возможностей не было. Ноль означает, что они были, но действие ни разу не выбрали.')}</p>
          <figure>
            <a href={demo}><img src={ru ? '/demo/stats-ru.webp' : '/demo/stats.webp'} loading="lazy" width="1440" height="900"
              alt={t('Open the demo Stats grid with position columns', 'Открыть демо с таблицей статов по позициям')} /></a>
            <figcaption>{t('Try a value in the demo. Action cells open details with ranges, boards, sizes and hands where available.',
              'Попробуйте нажать на значение в демо. В деталях статов по действиям можно посмотреть доступные диапазоны, доски, сайзинги и раздачи.')}</figcaption>
          </figure>
          <details><summary>{t('Three common differences in sample size', 'Почему у статов разная выборка')}</summary>
          <ul>
            <li><strong>3-Bet Total</strong>{t(' counts a re-raise facing exactly one raise when re-raising is possible. An open, a call and your squeeze count here. The individual position cells exclude that squeeze, so their counts can sum to less.',
              ' учитывает ререйз против одного рейза, когда можно повысить. Если после открытия был колл и вы сделали сквиз, он попадёт в Total. В ячейки по позициям сквиз не войдёт, поэтому сумма может быть меньше.')}</li>
            <li><strong>VPIP / PFR.</strong> {t('A voluntary call or raise counts for VPIP. PFR counts raises where raising was possible. Calling a covering shove can count for VPIP without a PFR opportunity. Winning the blinds without acting adds neither opportunity.',
              'Добровольный колл или рейз идёт в VPIP. Для PFR считаются рейзы в ситуациях, когда можно было повысить. Колл против покрывающего олл-ина попадёт в VPIP без возможности для PFR. Если все сфолдили до вашего BB, возможностей для обоих статов нет.')}</li>
            <li><strong>WTSD / WWSF.</strong> {t('Among hands with a flop action, count showdowns or wins respectively. W$SD counts wins among those showdowns. A preflop all-in without flop action stays outside all three.',
              'Среди раздач с действием на флопе считаются выходы на шоудаун и победы соответственно. W$SD показывает долю побед на этих шоудаунах. Префлоп-олл-ин без действия на флопе не войдёт ни в один из трёх статов.')}</li>
          </ul>
          </details>
          <p>{t('Look up a stat', 'Найти стат в словаре')} · <a href="#cbet">{t('Continuation bet', 'Контбет')}</a> · <a href="#vs-cbet">{t('Facing a c-bet', 'Ответ на контбет')}</a> · <a href="#reraises">3-Bet</a> · <a href="#showdown">WTSD</a></p>
          <p><a href={t('/docs/stats', '/ru/docs/stats')}>Mimir Open Stats</a>
            {t(' lists the formula, sample and examples for each stat.', ' показывает формулу, выборку и примеры для каждого стата.')}</p>
          <details><summary>{t('Why do two c-bet stats both show 49%?', 'Почему два разных контбета показывают 49%?')}</summary>
          <p>{t('In the desktop app, use the 2,000-hand sample and clear filters. In Stats → Open Stats, look up ',
            'В приложении откройте пример на 2 000 рук и сбросьте фильтры. В «Статистика → Open Stats» найдите ')}
            <a href={t('/docs/stats/cbet-flop', '/ru/docs/stats/cbet-flop')}>{t('Flop C-Bet', 'контбет флопа')}</a>
            {t(' (30/61) and ', ' (30/61) и ')}
            <a href={t('/docs/stats/reports-cbet-flop', '/ru/docs/stats/reports-cbet-flop')}>{t('Reports C-Bet', 'контбет отчётов')}</a>
            {t(' (45/91). With whole percentages both round to 49%. Reports includes reraised pots. The first stat requires exactly one preflop raise.',
              ' (45/91). При округлении до целых оба дают 49%. Отчёты включают банки с ререйзом. Для первого стата нужен ровно один префлоп-рейз.')}</p>
          <ol>
            <li>{t('Choose Compare counting rules to see the second value with the same filters. Open Denominator for the first stat. You have 30 bets and 31 other decisions. Only the bets count in Numerator.',
              'Нажмите «Сравнить правила расчёта», чтобы увидеть второе значение с теми же фильтрами. Откройте «Знаменатель» первого стата. Здесь 30 ставок и 31 другое решение. В «Числитель» входят только ставки.')}</li>
            <li>{t('Choose Excluded, select a reason and replay a hand. Look up its number in both stats. The list controls leave the total unchanged.',
              'Нажмите «Исключено», выберите причину и откройте руку в реплеере. Найдите её по номеру в обоих статах. Фильтры списка не меняют общий расчёт.')}</li>
          </ol>
          <p>{t('Open Stats checks the main value under the current Stats filters. A report may have a narrower selection. For reference entries, use the source report for actual figures.',
            'Open Stats проверяет основное значение с текущими фильтрами «Статистики». В отчёте выборка может быть уже. Для справочных карточек смотрите фактические числа в исходном отчёте.')}</p>
          </details>
          <p>{t('In cash Stats, Reference values adds estimates for six-max. Edit reference values adjusts these bounds without changing your hands or counts. See the ',
            'В кэш-статистике «Ориентиры» показывают оценки для 6-max. Через «Изменить ориентиры» можно настроить границы без изменения выборок и расчётов. Подробнее в ')}
            <a href={file('docs/specs/H2N-COMPATIBLE-STATS.md')}>{t('counting rules', 'правилах подсчёта')}</a>.</p>
        </>,
      },
      {
        id: 'hands', title: t('Hands and replayer', 'Раздачи и реплеер'),
        body: <ol>
          <li>{t('Open the hands behind a stat or go to Hands. Click a row for details and double-click to replay. Use ← and → to step through actions, Shift with an arrow to move between streets.',
            'Откройте раздачи из деталей стата или перейдите в «Раздачи». Один клик открывает детали, двойной запускает повтор. Стрелки ← и → переключают действия, с Shift можно перейти к другой улице.')}</li>
          <li>{t('Pause before the decision. Name the effective stack, the price of a call and the actions still possible. Write down what would change your choice before looking at the result.',
            'Остановитесь перед решением. Назовите эффективный стек, цену колла и доступные действия. До просмотра результата запишите, что могло бы изменить ваш выбор.')}</li>
          <li>{t('Right-click the row to mark it and add a tag, or use Mark on the open hand. Return via Hands → Marked. If the hand disappears, check both the filter bar and the selected tags.',
            'Нажмите правой кнопкой на строку, чтобы отметить раздачу и добавить тег, или нажмите «Отметить» в открытой раздаче. Вернитесь через «Раздачи → Отмеченные». Если раздача пропала, проверьте и фильтры, и выбранные теги.')}</li>
        </ol>,
      },
      {
        id: 'spots', title: t('Focus, Spots and Spot Review', 'Фокус, споты и разбор спота'),
        body: <>
          <p>{t('Choose a frequent decision in Focus, such as BB Fold to Steal. Compare your opportunities and frequency with the field. Open the row for Spot Review. A gap is a question to investigate, never a measure of lost money.',
            'В «Фокусе» найдите частую ситуацию, например BB Fold to Steal. Проверьте число возможностей и сравните частоту с полем. Нажмите на строку для разбора спота. Разница подсказывает вопрос для разбора, по ней нельзя оценить денежные потери.')}</p>
          <p>{t('A checklist row can show EV across every opportunity while its hand groups show only cases where you took the action. To see both folds and calls in the same situation, open the ',
            'Для строки из списка частот EV может охватывать все возможности, а группы рук показывают только выбранное действие. Чтобы увидеть и фолды, и коллы в одной ситуации, откройте ')}
            <a href="#study">{t('BB study', 'разбор защиты BB')}</a>.</p>
          <p>{t('In Spots select a preflop situation, then positions and the action on each street. X·b·C means you checked, they bet, you called. The path stays in Spots until you choose Use in other tabs. Save this spot keeps the rule so you can return with new filters. Work on this in Spot Review makes it a work item.',
            'В «Спотах» выберите префлоп-ситуацию, позиции и действия по улицам. X·b·C означает ваш чек, бет соперника и ваш колл. Путь остаётся в «Спотах», пока вы не нажмёте «Использовать в других вкладках». «Сохранить этот спот» сохраняет правило для повторного анализа с другими фильтрами. В разборе спота его можно «Взять в работу».')}</p>
        </>,
      },
      {
        id: 'results', title: t('Results, Money and Field', 'Результаты, деньги и поле'),
        body: <>
          <p>{t('In Results split cash play by stake and compare the graph with all-in EV. For bb/100, divide each hand’s net winnings by its own big blind, add them up and multiply by 100 divided by hands. Winning 10 bb over 200 hands gives 5 bb/100. An all-in adjustment cannot tell you if a call was correct.',
            'В «Результатах» разбейте кэш по лимитам и сравните график с EV олл-инов. Для bb/100 поделите чистый результат каждой раздачи на её большой блайнд, сложите и умножьте на 100, затем разделите на число раздач. Выигрыш 10 bb за 200 раздач даёт 5 bb/100. По поправке на олл-ины нельзя судить о правильности колла.')}</p>
          <p>{t('Money shows your cash accounts by month, room and currency regardless of the filter bar. Add rakeback and bonuses there. If a fixed percentage already covers the rakeback, avoid counting it a second time as a bonus. For tournament payouts switch Results to Tournaments.',
            'В «Деньгах» виден ваш кэш по месяцам, румам и валютам независимо от панели фильтров. Там можно внести рейкбек и бонусы. Если рейкбек уже учтён по фиксированному проценту, не добавляйте его повторно как бонус. Для турнирных выплат переключите «Результаты» на турниры.')}</p>
          <p>{t('In Field compare responses to the same bet size and street. Against you uses your bets. Against everyone in that breakdown uses opponents’ bets after you left the hand or when you were absent. A six-player pot where all opponents fold counts as one successful bet. Shown cards alone cannot reveal how often the field bluffs.',
            'В «Поле» сравните ответы на ставку одного размера на одной улице. В разбивке по ответам «Против вас» учитывает ваши ставки, «Против всех» — ставки оппонентов, когда вы уже вышли из раздачи или не участвовали. Если за столом из шести игроков на вашу ставку все сфолдили, это один успешный бет. По открытым картам нельзя определить частоту блефа всего поля.')}</p>
        </>,
      },
    ],
  };
}
