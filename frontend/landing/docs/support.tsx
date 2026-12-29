/** @jsxRuntime classic */
import * as React from 'react';
import type { Chapter, Guide } from './guide';

export function connections({ t }: Guide): Chapter {
  return {
    title: t('AI assistants', 'Помощники'),
    topics: [
      {
        id: 'mcp', title: t('Connect Codex or Claude via MCP', 'Подключение Codex и Claude по MCP'),
        body: <>
          <p>{t('Mimir MCP 2.0 lets a local client analyse completed sessions using read-only SQL. Install your preferred client separately. Keep the ',
            'Через Mimir MCP 2.0 локальный клиент может разбирать сыгранные сессии с помощью SQL-запросов на чтение. Установите выбранный клиент отдельно. Запустите и оставьте открытым ')}
            <a href="#desktop">{t('packaged desktop app', 'собранное приложение')}</a>
            {t(' open. Start in a separate database with ', '. Для первой проверки используйте отдельную базу с ')}
            <a href="#study">{t('700 fictional hands', '700 учебными раздачами')}</a>.</p>
          <ol>
            <li><strong>{t('Settings → Connections → Manage connections', 'Настройки → Подключения → Управление подключениями')}</strong>.
              {' '}{t('Under Quick setup choose Cash (default) for the example or Tournaments for tournament analysis. Select Codex, Claude Desktop or Claude Code. Each client has a separate permission.',
                'В «Быстрой настройке» выберите «Кэш» для примера (по умолчанию) или «Турниры» для турнирного разбора. Нажмите Codex, Claude Desktop или Claude Code. У каждого клиента своё разрешение.')}</li>
            <li>{t('Check the database and game type in the confirmation dialog. Choose one of the two options. Both register the mimir server in the client’s user settings.',
              'Сверьте базу и тип игры в окне подтверждения. Выберите один из двух вариантов. Оба добавят сервер mimir в личные настройки клиента.')}</li>
          </ol>
          <p><strong>{t('Set up only', 'Только настроить')}</strong>
            {t(' grants no new access. Choose it for ', ' не выдаёт новых разрешений. Выберите этот вариант для ')}
            <a href="#approval">{t('temporary pairing by code', 'временного подключения по коду')}</a>.
            {' '}{t('Existing permissions stay in effect.', 'Прежние разрешения останутся в силе.')}</p>
          <aside><strong>{t('Connect and trust', 'Подключить и доверять')}</strong>
            {t(' lets every chat with that client key read the selected database and game type until revoked, including future hands. The client may forward answers to its provider. Check the ',
              ' разрешит всем чатам с ключом клиента читать данные выбранного типа игры в этой базе до отзыва доступа, включая новые раздачи. Клиент может передать ответы провайдеру. Сначала проверьте ')}
            <a href="#approval">{t('data scope', 'состав данных')}</a>
            {t(' and room rules first.', ' и правила румов.')}</aside>
          <p>{t('Fully quit and reopen the client. In a new chat ask it to call ', 'Полностью закройте и снова откройте клиент. В новом чате попросите вызвать ')}
            <code>connect</code>{t(' in Mimir. If prompted, follow the pairing steps below. After connecting, check ', ' в Mimir. Если появится код, сверьте его по инструкции ниже. После подключения проверьте ')}
            <code>session_type</code> (<code>cash</code> / <code>tournament</code>).</p>
          <blockquote>{t('Call describe to list the available tables. Run query with SELECT count(*) FROM hands. Show only the count and the game type.',
            'Вызови describe для списка доступных таблиц. Выполни через query запрос SELECT count(*) FROM hands. Покажи только число раздач и тип игры.')}</blockquote>
          <p>{t('In the untouched example expect 700 cash hands. If you trusted a client in v1, choose the game type and Connect and trust again in v2. Restart the client. Your local hands and exercises need no conversion for this change.',
            'В исходном примере должно быть 700 кэш-раздач. Если вы доверяли клиенту в v1, в v2 выберите тип игры и снова нажмите «Подключить и доверять». Перезапустите клиент. Для смены версии MCP не нужно преобразовывать раздачи и упражнения.')}</p>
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
      {
        id: 'prompts', title: t('Questions for players and coaches', 'Запросы игроков и тренеров'),
        body: <>
          <p>{t('After connect, ask the assistant to check definitions with describe, then use query. Request the SQL, sample size and any missing data alongside the answer.',
            'После connect попросите помощника сверить определения через describe и выполнить запрос через query. Вместе с ответом запросите SQL, размер выборки и сведения о пропусках.')}</p>
          <h3>{t('Player · check the big blind sample', 'Игрок · проверка защиты BB')}</h3>
          <blockquote>{t('In the fictional cash database compare January and February 2025. Count direct BB replies to a BTN or SB open. Exclude intervening calls and raises. For each opener show folds, opportunities, frequency and opportunity share. Apply January’s rates to February’s mix. What explains the gap?',
            'В учебной кэш-базе сравни январь и февраль 2025 года. Возьми прямые ответы BB на открытие BTN или SB. Исключи раздачи с промежуточным коллом или рейзом. Для каждой позиции покажи фолды, возможности, частоту и долю возможностей. Примени январские частоты к февральскому составу. Что объясняет разницу?')}</blockquote>
          <p>{t('Compare with the ', 'Сверьте ответ с ')}<a href="#study">{t('worked example', 'учебным примером')}</a>.
            {' '}{t('Expect 90/200 and 110/200. Ask how the assistant identified a direct reply. Stored seat flags can differ from the rules in Stats.',
              'Ожидаются 90/200 и 110/200. Уточните, как помощник определил прямой ответ. Готовые признаки по игрокам могут отличаться от правил «Статистики».')}</p>
          <h3>{t('Coach · discuss a decision', 'Тренер · обсуждение решения')}</h3>
          <blockquote>{t('Find three BB decisions against a BTN open. Use only information available before the decision. Hide the recorded answer, later cards and result. Ask how a bigger open would change the choice. Do not select hands by profit or showdown.',
            'Найди три решения BB против открытия BTN. Используй только сведения, доступные до решения. Скрой сыгранное действие, следующие карты и итог. Спроси, как более крупное открытие изменит выбор. Не отбирай раздачи по прибыли или шоудауну.')}</blockquote>
          <p>{t('To save an exercise, create a ', 'Чтобы сохранить упражнение, создайте ')}<a href="#coach">{t('coach assignment', 'задание тренера')}</a>
            {t(' in Mimir. MCP can only read.', ' в Mimir. MCP работает только на чтение.')}</p>
          <h3>{t('Tournaments · check coverage', 'Турниры · проверка полноты данных')}</h3>
          <blockquote>{t('For each room and currency, count tournaments with hands and those with matching summaries. Join by room and tournament ID. List missing counts separately. Keep chip results apart from cash prizes.',
            'По каждому руму и валюте посчитай турниры с раздачами и турниры с подходящими саммари. Соединяй по руму и ID турнира. Отдельно укажи число пропусков. Не смешивай результат в фишках с денежными призами.')}</blockquote>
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
