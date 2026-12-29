/** @jsxRuntime classic */
import * as React from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import type { Chapter, Guide } from './guide';

const clients = ['Codex', 'Claude Desktop', 'Claude Code'];

function Prompt({ t, children }: { t: Guide['t']; children: string }) {
  return <div className="mcp-prompt" data-prompt="">
    <div className="mcp-toolbar">
      <button type="button" className="mcp-copy" hidden data-copy-prompt="">
        <Copy size={15} aria-hidden />{t('Copy prompt', 'Скопировать запрос')}
      </button>
      <span role="status" />
    </div>
    <div data-prompt-text="">{children}</div>
  </div>;
}

export function connections({ t }: Guide): Chapter {
  const client = <span data-client-name="">{t('the client', 'клиент')}</span>;
  return {
    title: t('AI and MCP', 'ИИ и MCP'),
    topics: [
      {
        id: 'mcp', title: t('Connect via MCP', 'Подключение через MCP'),
        body: <>
          <p className="lead">{t('Choose where to review your hands. Mimir MCP 2.0 keeps a separate read permission for each client.',
            'Выберите, где будете разбирать сыгранные руки. В Mimir MCP 2.0 у каждого клиента своё разрешение на чтение.')}</p>
          <div className="mcp-clients" data-client-picker="" hidden role="group" aria-label={t('MCP client', 'MCP-клиент')}>
            {clients.map(name => <button key={name} type="button" aria-pressed={false} data-client={name}>{name}</button>)}
          </div>
          <div className="mcp-steps">
            <h3>{t('Select a database and format', 'Выберите базу и формат')}</h3>
            <p>{t('In the ', 'В ')}<a href="#desktop">{t('installed desktop app', 'установленном приложении')}</a>
              {t(' open the database you want to analyse. Go to ', ' откройте нужную базу. Перейдите в ')}
              <strong>{t('Settings → Connections → Manage connections', 'Настройки → Подключения → Управление подключениями')}</strong>.
              {' '}{t('Under Quick setup select Cash (default) or Tournaments and click ', 'В «Быстрой настройке» выберите «Кэш» (по умолчанию) или «Турниры» и нажмите ')}
              <strong data-client-name="">{t('Codex, Claude Desktop or Claude Code', 'Codex, Claude Desktop или Claude Code')}</strong>.</p>
            <details>
              <summary>{t('Where is the button? See the Mimir window', 'Где искать кнопку? Экран Mimir на английском')}</summary>
              <img src="/docs/quick-en.png" width="900" height="600" loading="lazy"
                alt={t('Quick setup with Cash and Tournaments above the Codex, Claude Desktop and Claude Code buttons',
                  'В Quick setup над кнопками Codex, Claude Desktop и Claude Code находится переключатель Cash и Tournaments')} />
            </details>
            <h3>{t('Allow read access', 'Разрешите чтение')}</h3>
            <p>{t('Check the database and game type. ', 'Сверьте название базы и тип игры. ')}
              <strong>{t('Connect and trust', 'Подключить и доверять')}</strong>
              {t(' lets all chats using the key for ', ' разрешит всем чатам с ключом ')}
              <span data-client-name="">{t('this client', 'этого клиента')}</span>
              {t(' read this selection until revoked, including future hands. The client may send names, known cards and results to its provider. Check room rules before granting access.',
                ' читать эту выборку до отзыва доступа, включая будущие раздачи. Клиент может передать провайдеру ники, известные карты и результаты. Сначала проверьте правила румов.')}</p>
            <a className="mcp-next" href="#approval">{t('Temporary access and revocation', 'Как дать временный доступ или отозвать разрешение')} <ArrowRight size={16} aria-hidden /></a>
            <h3>{t('Check the connection', 'Проверьте подключение')}</h3>
            <p>{t('Leave Mimir open. Fully quit and restart ', 'Оставьте Mimir открытым. Полностью перезапустите ')}{client}
              {t(' and send this in a new chat.', ' и отправьте запрос в новом чате.')}</p>
            <Prompt t={t}>{t('Connect to Mimir with connect. If approval_required appears, show me the code and wait. Once I approve, repeat connect in the same process. Check the hands table with describe and use query to run SELECT count(*) FROM hands. Show only the game type and hand count.',
              'Подключись к Mimir через connect. При approval_required покажи мне код и дождись подтверждения. Затем повтори connect в том же процессе. Проверь таблицу hands через describe и выполни через query запрос SELECT count(*) FROM hands. Покажи только тип игры и число раздач.')}</Prompt>
            <div className="mcp-result"><Check size={17} aria-hidden /><span>
              {t('In the ', 'В ')}<a href="#study">{t('study sample', 'учебной базе')}</a>
              {t(' expect “Cash · 700 hands”.', ' ожидайте «Кэш · 700 раздач».')}</span></div>
          </div>
          <details>
            <summary>{t('Asked to pair again?', 'Снова появляется код?')}</summary>
            <p>{t('When upgrading from MCP 1.0, choose the game type and Connect and trust again, then restart the client. No hand or exercise conversion is needed. Set up only registers the server without granting new access. Existing permissions stay in effect.',
              'При переходе с MCP 1.0 снова выберите формат, нажмите «Подключить и доверять» и перезапустите клиент. Переносить раздачи и упражнения не нужно. «Только настроить» добавляет сервер без новых разрешений. Прежние разрешения остаются в силе.')}</p>
            <a href="#troubleshooting">{t('Troubleshooting', 'Решение проблем')}</a>
          </details>
          <details>
            <summary>{t('What does quick setup change?', 'Что меняет быстрая настройка?')}</summary>
            <p>{t('Install the client separately. Both options add the mimir server to the client’s user settings. Registration does not launch the client or send poker data. Keep the configuration private. For nonstandard paths, use Set up an MCP client in Connections.',
              'Клиент нужно установить отдельно. Оба варианта добавляют сервер mimir в личные настройки клиента. При настройке Mimir не запускает клиент и не передаёт раздачи. Храните конфигурацию в тайне. Для нестандартных путей откройте «Подключения → Настроить MCP-клиент».')}</p>
          </details>
        </>,
      },
      {
        id: 'prompts', title: t('Review prompts', 'Запросы для разбора'),
        body: <>
          <p className="lead">{t('After connecting, choose a question. Ask for the SQL, the exact sample and any exclusions. Compare the answer against Mimir before drawing conclusions.',
            'После подключения выберите вопрос. Попросите показать SQL, точную выборку и исключения. Прежде чем делать выводы, сверьте ответ с Mimir.')}</p>
          <h3>{t('Player · review one session', 'Игрок · разбор сессии')}</h3>
          <Prompt t={t}>{t('Ask me for the start and end of a completed cash session in Mimir local time and the hero account. Check the schema with describe. Use query to group my hands by room, stake and position. For each group show the hand count, net bb and bb/100. Count each hero seat once before joining any actions. Pick one frequent decision to review and explain how you counted opportunities.',
            'Уточни у меня начало и конец завершённой кэш-сессии по местному времени Mimir и аккаунт героя. Проверь схему через describe. Через query сгруппируй мои раздачи по руму, лимиту и позиции. Покажи число раздач, результат в bb и bb/100. Учти героя один раз за раздачу до соединения с действиями. Выбери одно частое решение для разбора и объясни, как посчитал возможности.')}</Prompt>
          <h3>{t('Player · large river bets at NL2', 'Игрок · ставки поля на ривере NL2')}</h3>
          <Prompt t={t}>{t('Check which room and stakes labels represent NL2 and confirm them with me. In decisions take only street = \'river\', NOT is_hero, players_remaining = 2, action = \'bet\' and bet_pct_pot >= 100. Group pot-sized bets and overbets separately for each room. Show total bets, showdowns, known and unknown cards. Among known cards show hand_strength counts and missing classifications. Keep unknown cards in the total. Do not infer bluff frequency from revealed hands.',
            'Уточни со мной, какие румы и обозначения лимита соответствуют NL2. Из decisions возьми ставки оппонентов при street = \'river\', NOT is_hero, players_remaining = 2, action = \'bet\' и bet_pct_pot >= 100. По каждому руму раздели ставки ровно в банк и овербеты. Покажи число ставок, шоудаунов, известных и неизвестных рук. Для известных карт дай разбивку по hand_strength и число пропусков. Оставь неизвестные руки в общем числе ставок. Не оценивай частоту блефа по вскрытым картам.')}</Prompt>
          <p>{t('The size is capped at what an opponent can call. A shove for 30 bb into 20 bb counts as 60% if only 12 bb can be called.',
            'Сайзинг ограничен суммой, которую можно уравнять. Если в банке 20 bb и соперник может ответить только на 12 bb, олл-ин 30 bb считается ставкой 60%.')}</p>
          <h3>{t('Player · audit the sample', 'Игрок · проверка выборки')}</h3>
          <Prompt t={t}>{t('Check my last Mimir query. Show the filters, distinct hands in hands and how many have decisions. Count rows and unique keys before and after each join. Check for missing cards, duplicated results and truncated replies. Show each rate as cases over opportunities. Leave it blank if there are no opportunities. Flag any rule that may differ from Stats.',
            'Проверь мой последний запрос к Mimir. Покажи фильтры, число разных раздач в hands и сколько из них есть в decisions. Сравни число строк и уникальных ключей до и после каждого соединения. Проверь пропуски карт, дубли результатов и усечение ответа. Покажи каждую частоту как число действий из числа возможностей. Без возможностей оставь частоту пустой. Отметь правила, которые могут отличаться от «Статистики».')}</Prompt>
          <h3>{t('Player · tournament summaries', 'Игрок · турнирные саммари')}</h3>
          <Prompt t={t}>{t('With tournament access, count distinct tournaments with hands and those with matching summaries by room and currency. Join on both room and tournament ID. Show missing summaries separately. Keep chip results apart from monetary prizes.',
            'В режиме турниров по каждому руму и валюте посчитай уникальные турниры с раздачами и турниры с подходящими саммари. Соединяй по руму и ID турнира. Отдельно покажи число пропусков. Не смешивай результат в фишках с денежными призами.')}</Prompt>
          <h3>{t('Coach · practise three decisions', 'Тренер · тренировка на трёх решениях')}</h3>
          <Prompt t={t}>{t('Find three direct hero BB replies to a BTN open with known hero cards. Do not select by result, showdown or recorded answer. Present one at a time. Before I answer, show only my cards, positions, stacks and prior actions. Ask how a larger open would change my choice. After my answer reveal the recorded decision without grading it. If fewer than three qualify, explain the shortfall.',
            'Найди три прямых ответа героя на BB против открытия BTN с известными картами героя. Не отбирай по результату, шоудауну или сыгранному действию. Давай по одной задаче. До ответа покажи только мои карты, позиции, стеки и предшествующие действия. Спроси, как более крупное открытие изменит выбор. После ответа раскрой сыгранное решение без оценки. Если решений меньше трёх, объясни почему.')}</Prompt>
          <p>{t('MCP only reads data. To save a round and its answers, set up a ', 'MCP работает только на чтение. Чтобы сохранить тренировку и ответы, создайте ')}
            <a href="#coach">{t('coach assignment', 'задание тренера')}</a>{t(' in Mimir.', ' в Mimir.')}</p>
          <h3>{t('Coach · track change over time', 'Тренер · проверка прогресса')}</h3>
          <Prompt t={t}>{t('Compare January and February 2025 in the fictional cash database. Use direct BB replies to a BTN or SB open, excluding intervening calls or raises. Show folds, opportunities, frequency and share of opportunities by opener. Apply January’s rates to February’s mix. How much of the gap remains? Suggest one follow-up question. A frequency change alone cannot show improvement.',
            'В учебной кэш-базе сравни январь и февраль 2025 года. Возьми прямые ответы BB на открытие BTN или SB без промежуточного колла или рейза. Для каждой позиции покажи фолды, возможности, частоту и долю возможностей. Примени январские частоты к февральскому составу. Какая часть разницы осталась? Предложи один вопрос для следующего разбора. Изменение частоты само по себе не доказывает прогресс.')}</Prompt>
          <p>{t('Compare with the ', 'Сверьте ответ с ')}<a href="#study">{t('worked example', 'учебным примером')}</a>.
            {' '}{t('Expect 90/200 and 110/200. To repeat on your own hands, specify one hero, room, stake and two complete periods. Stored seat flags may differ from Stats rules. The practice journal is private.',
              'Ожидаются 90/200 и 110/200. Для повтора на своих раздачах укажите одного героя, рум, лимит и два полных периода. Готовые признаки по игрокам могут отличаться от правил «Статистики». Журнал тренировок помощнику недоступен.')}</p>
        </>,
      },
      {
        id: 'approval', title: t('Scope, pairing and revocation', 'Доступ, сверка кода и отзыв'),
        body: <>
          <p><strong>{t('One database and one game type.', 'Одна база и один тип игры.')}</strong> {t(
            'Both temporary and trusted access include every room, stake and date in that selection, including restored records. Stats filters and chat instructions cannot narrow this permission. If you only want to share a sample, use a separate database containing just those hands.',
            'В обоих режимах доступны все румы, лимиты и даты для выбранного типа игры в этой базе, включая восстановленные записи. Фильтры «Статистики» и текст запроса в чате не ограничивают разрешение. Чтобы открыть только часть раздач, используйте отдельную базу с нужными раздачами.')}</p>
          <p>{t('Queries run locally. Results may include player names, IDs, times, stakes, known cards, actions, statistics and winnings. Tournament access also covers summaries and prizes. The client could reconstruct a hand or identify a player. Raw hand histories, private notes, tags, journals, saved exercises, settings and other databases are outside the SQL catalog.',
            'Запросы выполняются локально. В ответ могут попасть ники, идентификаторы, время, лимиты, известные карты, действия, статы и выигрыши. Для турниров доступны также саммари и призы. По этим данным можно восстановить раздачу или узнать игрока. Исходные тексты раздач, личные заметки, теги, журналы, сохранённые упражнения, настройки и другие базы недоступны через SQL.')}</p>
          <h3>{t('Temporary connection', 'Временное подключение')}</h3>
          <p>{t('In Quick setup choose Set up only. This adds the server without granting new access. If you already trust this client, revoke that permission first. Restart the client and ask it to call connect.',
            'В «Быстрой настройке» нажмите «Только настроить». Так вы добавите сервер без нового разрешения. Если клиенту уже выдан постоянный доступ, сначала отзовите его. Перезапустите клиент и попросите вызвать connect.')}</p>
          <ol>
            <li>{t('On approval_required compare the six digits in your client with Connections. Reject unexpected requests. Select Cash or Tournaments, verify the database name and read the disclosure.',
              'При ответе approval_required сверьте шесть цифр в клиенте и в «Подключениях». Неожиданный запрос отклоните. Выберите «Кэш» или «Турниры», проверьте имя базы и прочитайте условия доступа.')}</li>
            <li>{t('Leave any option to remember the key off. Confirm that the code matches and you can share these records. Choose Allow client next to the code. Have the same client process repeat connect. Review recent requests in Connections.',
              'Не включайте запоминание ключа. Подтвердите совпадение кода и право передать данные. Нажмите «Разрешить доступ клиенту» с нужным кодом. Повторите connect в том же процессе клиента. Последние запросы видны в «Подключениях».')}</li>
            <li>{t('Choose Stop access in Connections or the app header. Another read should fail. Temporary access lasts up to 30 minutes from the request and ends on disconnect, app exit, database switch or a change to the data.',
              'Нажмите «Отключить доступ» в «Подключениях» или верхней панели. Следующее чтение должно завершиться отказом. Временный доступ действует до 30 минут с момента запроса и прекращается при разрыве связи, выходе из приложения, смене базы или изменении данных.')}</li>
          </ol>
          <h3>{t('Trusted client', 'Доверенный клиент')}</h3>
          <p>{t('Choose Revoke access for that client in Connections. This ends access for all chats with the key. Switching databases does not move a grant. Revoke it before authorizing another selection. The client entry stays installed. Removing the entry alone does not revoke the key. You cannot recall answers already sent.',
            'В «Подключениях» отзовите доступ у нужного клиента. Это закроет доступ всем чатам с его ключом. При смене базы разрешение не переносится. Отзовите его, прежде чем открыть другую базу или тип игры. Настройка клиента сохранится. Удаление одной записи клиента не отзывает ключ. Вернуть уже переданные ответы нельзя.')}</p>
        </>,
      },
    ],
  };
}

export function support({ t, file }: Guide): Chapter {
  return {
    title: t('Data and support', 'Данные и поддержка'),
    topics: [
      {
        id: 'backup', title: t('Backup, restore and updates', 'Копии, восстановление и обновления'),
        body: <>
          <p><strong>{t('Data → This computer → Backup → Back up', 'Данные → Этот компьютер → Резервная копия → Сохранить')}</strong>.
            {' '}{t('Wait for any import or rebuild to finish. Verify the saved file in the destination folder. It contains every database in this profile, including histories, notes and exercise progress. Store it privately and keep original files separately.',
              'Дождитесь конца импорта или пересчёта. Проверьте файл в папке назначения. В нём все базы профиля, включая истории, заметки и прогресс упражнений. Храните его приватно, а исходные файлы — отдельно.')}</p>
          <ol>
            <li>{t('Before an upgrade, stop the app and backend and copy the whole data folder. Test on a copy. Startup may convert storage to DuckDB 2.0 and rebuild statistics from stored texts. iPoker hands leave calculations, associated notes and marks are removed. Retained texts can be exported in Data.',
              'Перед обновлением остановите приложение и сервер, скопируйте всю папку данных. Проверяйте новую версию на копии. При старте возможен переход на DuckDB 2.0 и пересчёт статистики из сохранённых текстов. Раздачи iPoker исключаются из расчётов, связанные заметки и отметки удаляются. Сохранённые тексты можно экспортировать в «Данных».')}</li>
            <li>{t('Restore… replaces every database in the profile. Back up the current state separately first. Close other copies, allow space for both files and conversion, then select only a trusted backup. The previous file remains as poker.duckdb.bak until a later restore.',
              '«Восстановить…» заменит все базы профиля. Заранее сделайте отдельную копию текущего состояния. Закройте другие экземпляры, оставьте место для двух файлов и преобразования, выберите только проверенную копию. Прежний файл сохранится как poker.duckdb.bak до следующего восстановления.')}</li>
            <li>{t('Check the active database, hand counts and saved exercises. Review restored folder paths under Data → Auto import. Enable monitoring and archiving separately. Check client permissions and reconnect if needed.',
              'Сверьте активную базу, число раздач и сохранённые упражнения. Проверьте восстановленные пути в «Данные → Автоимпорт». Наблюдение за папками и архивацию включайте отдельно. Проверьте доступ клиентов и при необходимости подключите их заново.')}</li>
          </ol>
          <p>{t('A manual update check in desktop Settings contacts GitHub. Download and installation are manual.', 'При ручной проверке обновлений в «Настройках» приложение обращается к GitHub. Загрузка и установка выполняются вручную.')}</p>
        </>,
      },
      {
        id: 'troubleshooting', title: t('Troubleshooting', 'Если что-то не работает'),
        body: <>
          <h3>{t('The launcher stops or the database is empty', 'Сервер не запускается или база пуста')}</h3>
          <p>{t('Check the Node version and ports 4242 and 4243. Identify any program using them before deciding whether to close it. Verify OHM_DATA_DIR in the launch terminal and the selected database. Check session type, player, date range and filters before importing again.',
            'Проверьте версию Node и порты 4242 и 4243. Прежде чем закрывать программу, выясните, кто занимает порт. Проверьте OHM_DATA_DIR в терминале запуска и выбранную базу. До повторного импорта сверьте тип сессии, игрока, даты и фильтры.')}</p>
          <p>{t('Split large uploads. One request allows 512 MiB of files, 500 MiB of unpacked text and 20,000 ZIP entries. Free disk space and retry a failed rebuild from the progress banner. Check the ',
            'Разделите крупную загрузку. На запрос допускается 512 МиБ файлов, 500 МиБ распакованного текста и 20 000 записей ZIP. Освободите место на диске и повторите неудавшийся пересчёт из панели прогресса. См. ')}
            <a href={file('docs/specs/LOCAL-DATA.md')}>{t('import limits', 'ограничения импорта')}</a>.</p>
          <h3>{t('No client tools or repeated approval requests', 'Нет инструментов или код запрашивается снова')}</h3>
          <p>{t('Check that Mimir is running from a permanent location. Fully restart the client and use a new chat. A browser, development session or mounted AppImage cannot provide the executable. A remote client needs a local adapter.',
            'Проверьте, что Mimir запущен из постоянной папки. Полностью перезапустите клиент и откройте новый чат. Браузер, режим разработки и смонтированный AppImage не предоставляют команду запуска. Удалённому клиенту нужен локальный адаптер.')}</p>
          <p>{t('For custom settings or a conflict, save a private copy of the existing configuration. Inspect the mimir entry and correct it manually using Connections → Set up an MCP client. Use the generated executable path and the single argument mcp. Never paste configuration keys into chat. Recheck the path if the app moves.',
            'При нестандартных настройках или конфликте сохраните приватную копию файла конфигурации. Проверьте запись mimir и исправьте её вручную по образцу из «Подключения → Настроить MCP-клиент». Укажите сгенерированный путь и один аргумент mcp. Не вставляйте ключи из конфигурации в чат. При переносе приложения проверьте путь заново.')}</p>
          <ul>
            <li>{t('On access_ended or data_changed wait for any rebuild, then call connect again. On approval_required wait for confirmation. If the code keeps changing, keep the same helper process open for both calls.',
              'При access_ended или data_changed дождитесь конца пересчёта и снова вызовите connect. При approval_required дождитесь подтверждения. Если код постоянно меняется, убедитесь, что оба вызова идут из одного процесса клиента.')}</li>
            <li>{t('For scope_denied check the database and game type. If a table is missing, use describe. Tournament summaries require tournament access. If only old tools appear, restart the client and repeat ',
              'При scope_denied проверьте базу и тип игры. Если таблица отсутствует, вызовите describe. Турнирные саммари доступны в режиме турниров. Если видны только старые инструменты, перезапустите клиент и повторите ')}
              <a href="#mcp">{t('MCP 2.0 setup', 'настройку MCP 2.0')}</a>.</li>
            <li>{t('For timeout or resource_limit, narrow the dates and aggregate before joining tables. If truncated is true, request a smaller summary or more pages. Never treat a partial result as the full sample.',
              'При timeout или resource_limit сократите период и сгруппируйте данные перед соединением таблиц. Если в ответе truncated равно true, запросите более короткую сводку или следующие страницы. Не принимайте неполный результат за всю выборку.')}</li>
          </ul>
        </>,
      },
      {
        id: 'privacy', title: t('Sharing and bug reports', 'Приватность и сообщения об ошибках'),
        body: <>
          <p>{t('Share hand replaces names by default. Anyone with the link can recover cards, bets and results. Links do not expire and cannot be revoked. Avoid sharing sensitive hands even with names hidden.',
            'При отправке ссылки на раздачу ники по умолчанию заменяются. Любой получатель может восстановить карты, ставки и результат. Ссылки бессрочные, отозвать их нельзя. Не делитесь чувствительными данными даже со скрытыми никами.')}</p>
          <p>{t('Reproduce a problem using fictional data. Include OS, version, room, steps, expected and actual results. For stats give both counts and the filters. Use Feedback after checking the preview or ',
            'Повторите проблему на вымышленных данных. Укажите ОС, версию, рум, шаги, ожидаемый и фактический результат. Для статов приложите оба счётчика и фильтры. Проверьте предпросмотр перед отправкой отзыва или ')}
            <a href="https://github.com/tonysafonov/mimir-poker/issues/new/choose">{t('open a GitHub issue', 'создайте задачу на GitHub')}</a>.
            {' '}{t('Omit private hands, files, paths, logs and keys. Review ', 'Не прикладывайте личные раздачи, файлы, пути, журналы и ключи. Проверьте ')}
            <a href={t('/privacy.html', '/privacy-ru.html')}>{t('what leaves the computer', 'какие данные уходят с компьютера')}</a>.
            {' '}{t('Report vulnerabilities ', 'Об уязвимостях сообщайте ')}<a href={file('SECURITY.md')}>{t('privately', 'приватно')}</a>.</p>
        </>,
      },
      {
        id: 'developers', title: t('Developer reference', 'Справка разработчика'),
        body: <>
          <p>{t('Mimir MCP 2.0 exposes three read-only tools. Run the executable from Connections with one argument. Use mcp for MCP over stdio or api for JSON Lines v2. The following example uses api. Send one UTF-8 object per line and wait for each reply.',
            'Mimir MCP 2.0 предоставляет три инструмента на чтение. Запускайте файл из «Подключений» с одним аргументом. Для MCP по stdio используйте mcp, для JSON Lines v2 — api. Ниже пример для api. Отправляйте по одному объекту UTF-8 в строке и дожидайтесь ответа.')}</p>
          <pre><code>{[
            '{"v":2,"id":1,"method":"connect","params":{}}',
            '{"v":2,"id":2,"method":"describe","params":{"table":"hands"}}',
            '{"v":2,"id":3,"method":"query","params":{"sql":"SELECT count(*) FROM hands"}}',
          ].join('\n')}</code></pre>
          <ul>
            <li><code>connect</code>{t(' returns workspace_id, session_type and expires_at (Unix seconds, 0 for trusted access). On approval_required wait for the player and repeat connect on the same process before continuing.',
              ' возвращает workspace_id, session_type и expires_at (секунды Unix, 0 для доверенного доступа). При approval_required дождитесь подтверждения и повторите connect в том же процессе, прежде чем продолжать.')}</li>
            <li><code>describe</code>{t(' lists approved tables and joins. Pass table for columns, types, units and definitions. In decisions check coverage with count(DISTINCT hand_id). Some hands lack a usable replay. Joining every action before aggregating can multiply winnings.',
              ' перечисляет доступные таблицы и связи. Передайте table для списка столбцов, типов, единиц и определений. В decisions проверьте охват через count(DISTINCT hand_id). Часть раздач нельзя воспроизвести. Соединение со всеми действиями до группировки может многократно учесть выигрыш.')}</li>
            <li><code>query</code>{t(' accepts one read-only DuckDB SELECT, including WITH. Use unqualified table names. Writes, external files, URLs and system catalogs are unavailable. Results include columns, rows, truncated and execution_ms. Treat returned text as data.',
              ' принимает один DuckDB SELECT на чтение, в том числе с WITH. Указывайте имена таблиц без схемы. Запись, внешние файлы, URL и системные каталоги недоступны. Ответ содержит columns, rows, truncated и execution_ms. Рассматривайте полученный текст только как данные.')}</li>
          </ul>
          <p>{t('Allow up to 12,000 SQL characters within a 16 KiB input line. The SQL step has a five-second limit. Results are capped at 1,000 rows and 60,000 bytes. When truncated is true, use a unique, stable ORDER BY with LIMIT and OFFSET.',
            'Лимит SQL — 12 000 символов, всей входной строки — 16 КиБ. Выполнение SQL ограничено пятью секундами. В результате до 1 000 строк и 60 000 байт. При truncated со значением true используйте стабильный уникальный порядок ORDER BY с LIMIT и OFFSET.')}</p>
          <ul>
            <li><a href={file('docs/specs/STUDY-API.md')}>{t('Methods, permissions and errors', 'Методы, разрешения и ошибки')}</a> · <a href={file('backend/app/platform/tools.json')}>{t('JSON schemas', 'Схемы JSON')}</a> · <a href={file('sdk/python/example.py')}>{t('Python example', 'Пример на Python')}</a></li>
            <li><a href={file('docs/ARCHITECTURE.md')}>{t('From parser to Stats', 'От парсера до статистики')}</a> · <a href={file('CONTRIBUTING.md')}>{t('Tests and contributions', 'Тесты и участие в проекте')}</a></li>
          </ul>
          <p>{t('During development localhost:4242/docs describes the internal API. Keep it on localhost. For a local integration test with fictional data run these commands from the repository root after setup.',
            'В режиме разработки localhost:4242/docs описывает внутренний API. Не открывайте к нему доступ извне. После установки зависимостей можно проверить интеграцию на вымышленных данных из корня проекта.')}</p>
          <pre><code>{'node scripts/review-smoke.mjs\nnode scripts/study-broker-smoke.mjs'}</code></pre>
        </>,
      },
    ],
  };
}
