// Only the main process can call the registration endpoints. Never accept a
// path, key, permission choice or database name from a renderer.
const names = new Map([['codex', 'Codex'], ['claude-desktop', 'Claude Desktop'], ['claude-code', 'Claude Code']]);

function clientSetup({ request, confirm }) {
  let busy = false;
  return async (client, workspace, session, locale) => {
    const name = names.get(client);
    if (!['cash', 'tournament'].includes(session) || !name || !Number.isSafeInteger(workspace) || workspace <= 0) return 'invalid_request';
    if (busy) return 'busy';
    busy = true;
    try {
      const selection = { workspace_id: workspace, session_type: session };
      const { result } = await request('setup-info', selection);
      if (!result) return 'data_changed';
      const db = result.name.replace(/[\p{Cc}\p{Cf}]/gu, ' ');
      const ru = locale === 'ru';
      const format = session === 'cash' ? (ru ? 'кеш' : 'cash') : (ru ? 'турниры' : 'tournaments');
      const { response } = await confirm({
        type: 'question',
        message: ru ? 'Подключить ' + name + ' к Mimir Poker?' : 'Connect ' + name + ' to Mimir Poker?',
        detail: ru
          ? `Mimir добавит сервер mimir в личные настройки ${name}.\n\n«Подключить и доверять» разрешит всем чатам этого клиента выполнять SQL-запросы на чтение базы «${db}» (только ${format}) до отзыва доступа. Клиент может передать провайдеру имена, известные карты, действия и результаты, в том числе из новых раздач. Исходные истории и личные заметки недоступны.\n\n«Только настроить» не выдаёт новых разрешений.`
          : `Mimir will register the mimir server in your ${name} user settings.\n\n“Connect and trust” lets all chats using this client run read-only SQL on “${db}” (${format} only) until revoked, including future hands. The client may send names, known cards, actions and results to its provider. Raw histories and private notes are excluded.\n\n“Set up only” grants no new access.`,
        buttons: ru ? ['Подключить и доверять', 'Только настроить', 'Отмена'] : ['Connect and trust', 'Set up only', 'Cancel'],
        defaultId: 1, cancelId: 2, noLink: true,
      });
      if (response !== 0 && response !== 1) return 'cancelled';
      const answer = await request('setup-client', {
        client, ...selection, revision: result.revision, trust: response === 0,
      });
      if (!answer.result) return answer.error?.code || 'storage_error';
      return answer.result.trusted ? 'trusted' : 'configured';
    } catch {
      return 'storage_error';
    } finally {
      busy = false;
    }
  };
}

module.exports = { clientSetup };
