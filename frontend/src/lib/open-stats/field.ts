import registry from './registry.json';
import type { OpenStat } from './types';

type Source = 'opponents_field' | 'field_composition' | 'field_bets' | 'field_audits'
  | 'field_shoves' | 'reports/spot_tree';

/** Each Field figure states its unit. One bet can generate several replies and
 * each player can contribute many seats. The cards use their own denominators. */
export function fieldStats(ru: boolean): OpenStat[] {
  const pick = (en: string, russian: string) => ru ? russian : en;
  const stats: OpenStat[] = [];
  function add(
    key: string, source: Source, titles: [string, string], description: string,
    numerator: string, denominator: string, sample: string, example: [string, string, string],
    note: string, related: string[], formula = pick('100 × numerator / denominator, %', '100 × числитель / знаменатель, %'),
    aliases: string[] = [],
  ) {
    const title = titles[ru ? 1 : 0];
    const id = 'field.' + key;
    const [first, second, explanation] = example;
    const prompt = ru
      ? `Проверь через Mimir MCP показатель «${title}». ${description} Согласуй игрока, формат, даты, лимит, фильтры и группу соперников. Вызови connect и describe. Выборка — ${sample} Формула — ${formula} (${numerator} / ${denominator}). Если доступных полей достаточно, выполни query и покажи SQL, исходные числа и пропуски без имён. Если полей не хватает, назови их и не подменяй результат оценкой.`
      : `Check “${title}” with Mimir MCP. ${description} Confirm player, format, dates, stakes, filters and opponent group. Use connect and describe. Sample — ${sample} Formula — ${formula} (${numerator} / ${denominator}). If the necessary fields are available, run query and show the SQL, raw counts and missing data without names. Otherwise list the missing fields and stop before estimating.`;
    stats.push({
      id, rowId: id, slug: 'field-' + key.replaceAll('_', '-'), title, rowTitle: title,
      kind: 'reference', section: 'field', group: pick('Field', 'Поле'), column: 'Total',
      description, numerator, denominator, sample, formula, notes: [note], aliases: [...titles, ...aliases],
      rules: [], version: registry.version, code: 'backend/app/' + source + '.py',
      test: 'backend/tests/test_' + source.replace('reports/', '') + '.py',
      related: related.map(k => 'field.' + k), prompt,
      examples: [{ steps: [first, second], effect: 'input', explanation }],
    });
  }

  const pool = 'opponents_field';
  const composition = 'field_composition';
  const bets = 'field_bets';
  const audits = 'field_audits';
  const shoves = 'field_shoves';
  const scope = pick('Use one player, format and set of filters. A player who appears often contributes many seats.',
    'Выберите игрока, формат и фильтры. Чем чаще встречается соперник, тем больше мест он даёт выборке.');
  add('pooled_rate', pool, ['Pooled action frequency', 'Частота действия в поле'],
    pick('Combine the underlying counts for all eligible opponents before dividing.', 'Сначала сложите счётчики подходящих соперников и только потом разделите их.'),
    pick('Actions taken', 'Действия'), pick('Opportunities for that action', 'Возможности для этого действия'), scope,
    [pick('One player raises 2 of 10 times', 'Один игрок повышает 2 раза из 10'), pick('Another raises 3 of 30', 'Другой повышает 3 раза из 30'), pick('5 of 40 opportunities give 12.5%.', '5 из 40 возможностей дают 12,5%.')],
    pick('For your own field, all your hero accounts are excluded. For another target, only that target’s accounts are excluded.',
      'Из вашего поля исключаются все ваши игровые аккаунты. Для другого игрока исключаются только его аккаунты.'), ['top_five', 'wilson']);
  add('against_you', pool, ['Actions against you', 'Действия против вас'],
    pick('Count the field’s General actions whose stored decision points to one of your selected seats.', 'Учитываются действия поля из основной таблицы, для которых сохранённое решение указывает на ваше место.'),
    pick('Cases against you', 'Действия против вас'), pick('Opportunities against you', 'Возможности против вас'),
    pick('Action rows for a selection of your own accounts.', 'Строки действий при выборе собственных аккаунтов.'),
    [pick('80 opportunities in total', 'Всего 80 возможностей'), pick('12 against you, 3 raises', '12 против вас, 3 рейза'), '3 / 12 = 25%.'],
    pick('Decisions without a matching stored seat stay outside this comparison. Sharing a table is insufficient.',
      'Одного участия в раздаче мало. Решения без совпадающего сохранённого места в эту колонку не попадают.'), ['pooled_rate']);
  add('top_five', pool, ['Top five players’ share', 'Доля пяти самых частых соперников'],
    pick('How much of this group comes from its five most frequent players?', 'Какую часть мест в группе занимают пять самых частых соперников?'),
    pick('Seats of the five most frequent players', 'Места пяти самых частых игроков'), pick('All seats in the group', 'Все места группы'), scope,
    [pick('1,000 opponent seats', '1 000 мест соперников'), pick('540 seats from five players', '540 мест у пяти игроков'), '540 / 1 000 = 54%.'],
    pick('Above 50%, the Field warns that repeated players can make intervals look narrow.', 'Выше 50% появляется предупреждение. Повторяющиеся игроки могут создавать впечатление высокой точности.'), ['pooled_rate', 'wilson']);
  add('opponents_per_hand', composition, ['Opponents per hand', 'Соперники за раздачу'],
    pick('Count each opponent once in each hand they play.', 'Каждый соперник даёт одно место за каждую сыгранную раздачу.'),
    pick('Opponent seats', 'Места соперников'), pick('Selected hands', 'Выбранные раздачи'), scope,
    [pick('Three opponents in one hand', 'Трое соперников в первой раздаче'), pick('Five in the next', 'Пятеро в следующей'), '(3 + 5) / 2 = 4.'],
    pick('When viewing one type, keep all selected hands in the denominator.', 'Для отдельного типа в знаменателе остаются все выбранные раздачи.'), ['seat_share', 'tables_with_fish'],
    pick('Seats / hands', 'Места / раздачи'));
  const types = pick('Cash hands. Types reflect the current classification, including manual labels.',
    'Кэш-раздачи. Типы берутся из текущей классификации с учётом ручных меток.');
  add('seat_share', composition, ['Seat share by player type', 'Доля мест по типу игрока'],
    pick('Measure how often a seat belongs to a regular, a recreational player or a player without a type.',
      'Показывает, какую долю мест занимают регуляры, фиши или игроки без типа.'),
    pick('Seats of this type', 'Места выбранного типа'), pick('All opponent seats', 'Все места соперников'), types,
    [pick('500 seats in the period', '500 мест за период'), pick('125 are untyped', '125 без типа'), '125 / 500 = 25%.'],
    pick('A player can occupy many seats over time. Untyped seats stay in the total.', 'Один игрок может занять много мест за период. Места без типа входят в итог.'), ['opponents_per_hand', 'regs_only']);
  const allHands = pick('All selected hands', 'Все выбранные раздачи');
  add('tables_with_fish', composition, ['Tables with a Fish', 'Столы с фишем'],
    pick('A hand qualifies if at least one opponent has the Fish label.', 'Раздача подходит, если хотя бы у одного соперника стоит метка «Фиш».'),
    pick('Hands with at least one Fish', 'Раздачи хотя бы с одним фишем'), allHands, types,
    [pick('20 hands played', 'Сыграно 20 раздач'), pick('Four with one Fish, two with two', 'Четыре с одним фишем и две с двумя'), '(4 + 2) / 20 = 30%.'],
    pick('Multiple Fish at the same table still contribute one hand.', 'Даже с несколькими фишами раздача учитывается один раз.'), ['regs_only', 'seat_share'], undefined, ['fish', 'фиш', 'любитель']);
  add('regs_only', composition, ['Tables with regulars only', 'Столы только с регулярами'],
    pick('At least one opponent must be present and every opponent must be a regular.', 'Нужен хотя бы один соперник, и каждый соперник должен быть регуляром.'),
    pick('Hands where every opponent is a regular', 'Раздачи, где все соперники регуляры'), allHands, types,
    [pick('30 hands, 12 with only regulars', '30 раздач, из них 12 только с регулярами'), pick('Six other hands include untyped seats', 'Ещё в шести есть игроки без типа'), '12 / 30 = 40%.'],
    pick('One untyped player excludes the hand from the numerator.', 'Один игрок без типа исключает раздачу из числителя.'), ['tables_with_fish', 'seat_share']);

  const perBet = pick('Bets with at least one response in this spot, size and comparison group.',
    'Ставки с ответом в выбранной ситуации, группе размеров и группе сравнения.');
  const countedBets = pick('All eligible bets', 'Все подходящие ставки');
  const sides = pick('Against you uses your bets. Against everyone uses opponents’ bets made after you were out. For a specific type, every opponent still to act must belong to that type.',
    '«Против вас» берёт ваши ставки. «Против всех» берёт ставки соперников после вашего выхода из раздачи. При выборе типа ему должны соответствовать все, кому ещё предстоит ответить.');
  add('fold', bets, ['Everyone folded', 'Все сбросили'],
    pick('How often did every responder fold to the same bet?', 'Как часто все отвечавшие на одну ставку выбрали фолд?'),
    pick('Bets answered only by folds', 'Ставки, на которые все ответили фолдом'), countedBets, perBet,
    [pick('20 bets, 8 received only folds', '20 ставок, на 8 ответили только фолдами'), pick('Two folds to one bet count once', 'Два фолда на одну ставку дают один случай'), '8 / 20 = 40%.'],
    sides + ' ' + pick('A player already all-in cannot respond and may still win the pot.', 'Игрок в олл-ине уже не отвечает, но может выиграть банк.'), ['call', 'raise', 'required_fold'], undefined, ['fold equity', 'фолд-эквити']);
  add('call', bets, ['Called without a raise', 'Колл без рейза'],
    pick('A bet counts once if someone calls and nobody raises.', 'Ставка учитывается один раз, если был хотя бы один колл и не было рейза.'),
    pick('Bets called without a raise', 'Ставки с коллом без рейза'), countedBets, perBet,
    [pick('20 bets, 10 received calls', '20 ставок, 10 получили коллы'), pick('Two of those also received a raise', 'После двух из них был ещё и рейз'), '(10 − 2) / 20 = 40%.'],
    sides, ['fold', 'raise', 'known_callers']);
  add('raise', bets, ['Bet raised', 'На ставку ответили рейзом'],
    pick('A raise takes precedence over earlier calls to the same bet.', 'Рейз определяет результат ставки, даже если до него уже был колл.'),
    pick('Bets that drew a raise', 'Ставки, получившие рейз'), countedBets, perBet,
    [pick('20 bets with replies', '20 ставок с ответами'), pick('Four were raised', 'На четыре ответили рейзом'), '4 / 20 = 20%.'],
    pick('Everyone folded, called and raised partition the same bets. The individual reply table can have a larger sample.',
      'Фолд всех, колл и рейз делят одни и те же ставки на три группы. В таблице отдельных ответов выборка может быть больше.'), ['fold', 'call', 'raise_per_reply']);
  add('size_share', bets, ['Your size distribution', 'Распределение ваших размеров ставок'],
    pick('Measure your use of a size within a single betting line.', 'Показывает, как часто вы выбираете размер ставки в одной линии.'),
    pick('Your bets in this size band', 'Ваши ставки этого размера'), pick('All your bets in this row', 'Все ваши ставки в строке'),
    pick('All opponent types, including sizes outside the usual bands.', 'Все типы соперников и все размеры, включая ставки вне обычных групп.'),
    [pick('60 flop continuation bets', '60 контбетов на флопе'), pick('18 were over 35% through 50% of the pot', '18 больше 35% и до 50% банка включительно'), '18 / 60 = 30%.'],
    pick('Choosing an opponent type changes the response frequencies while your own size distribution stays fixed.',
      'Выбор типа соперника меняет частоты ответов. Распределение ваших размеров ставок остаётся прежним.'), ['fold', 'required_fold']);
  add('required_fold', bets, ['Required fold frequency', 'Необходимая частота фолда'],
    pick('At what fold frequency does a bluff that loses whenever called break even?', 'Как часто нужен фолд для безубыточности блефа, который проигрывает при любом продолжении?'),
    pick('Amount risked', 'Размер риска'), pick('Pot before the bet plus risk', 'Банк до ставки плюс риск'),
    pick('Priced bets on both sides, across player types. Exclude bets made with another player already all-in.',
      'Ставки с известной ценой с обеих сторон по всем типам игроков. Ставки при уже выставившемся сопернике исключаются.'),
    [pick('Pot of 10 bb', 'Банк 10 бб'), pick('Bet of 5 bb', 'Ставка 5 бб'), pick('5 / (10 + 5) ≈ 33.3%.', '5 / (10 + 5) ≈ 33,3%.')],
    pick('The displayed band spans the 10th to 90th percentiles of individual prices. It describes bet sizes. It does not measure sampling error.',
      'Границы соответствуют 10-му и 90-му процентилям отдельных порогов. Разброс описывает размеры ставок. По нему нельзя судить об ошибке выборки.'),
    ['fold', 'required_equity', 'wilson'], pick('100 × risk / (pot + risk), %', '100 × риск / (банк + риск), %'), ['break-even fold', 'порог фолда']);
  add('required_equity', bets, ['Required equity to call', 'Необходимое эквити для колла'],
    pick('A heads-up call closes the action. Compare its price to the final pot before rake.', 'В банке на двоих колл завершает торговлю. Сравните цену колла с итоговым банком до рейка.'),
    pick('Bet size B', 'Ставка B'), pick('Pot P before the bet plus 2B', 'Банк P до ставки плюс 2B'),
    pick('The bettor view uses the middle 80% of prices for sized bets. Raises are excluded.', 'Для ставивших берутся центральные 80% порогов для ставок известного размера. Рейзы исключены.'),
    [pick('Bet of 5 into 10', 'Ставка 5 в банк 10'), pick('Calling 5 makes a pot of 20', 'После колла 5 в банке будет 20'), '5 / 20 = 25%.'],
    pick('This price alone does not account for future betting, extra callers or rake. The equity threshold equals the required bluff share only for a pure bluff catcher without ties.',
      'Этот порог не учитывает будущие ставки, дополнительных коллеров и рейк. Он равен нужной доле блефов только для руки, которая бьёт все блефы, проигрывает всему вэлью и не делит банк.'),
    ['required_fold', 'river_calls_by_size', 'nothing'], '100 × B / (P + 2B), %', ['pot odds', 'шансы банка', 'call needed']);

  const replies = pick('One observation per responding player. The first raise ends the replies to the original bet.',
    'По одному наблюдению на каждого ответившего игрока. Первый рейз завершает ответы на исходную ставку.');
  add('raise_per_reply', bets, ['Raise frequency per reply', 'Частота рейза среди ответов'],
    pick('Count raises among individual responses in the chosen line and size band.', 'Считаем рейзы среди отдельных ответов на ставку выбранной линии и размера.'),
    pick('Replies that raised', 'Ответы рейзом'), pick('Folds, calls and raises', 'Фолды, коллы и рейзы'), replies,
    [pick('30 bets drew 40 replies', 'На 30 ставок получено 40 ответов'), pick('Eight replies were raises', 'Восемь ответов рейзом'), '8 / 40 = 20%.'],
    pick('A selected player type applies to the responder. A call followed by a raise supplies two replies.',
      'При выборе типа проверяется отвечающий игрок. Колл и последующий рейз дают два ответа.'), ['raise', 'check_raise']);
  add('check_raise', bets, ['Check-raise vs. flop C-Bet', 'Чек-рейз против контбета флопа'],
    pick('Keep replies to the preflop aggressor’s flop bet from players who already checked.', 'Берутся ответы на ставку префлоп-агрессора на флопе от игроков, уже сделавших чек.'),
    pick('Raises after checking', 'Рейзы после чека'), pick('Replies after checking', 'Ответы после чека'), replies,
    [pick('40 replies after a check', '40 ответов после чека'), pick('Six check-raises', 'Шесть чек-рейзов'), '6 / 40 = 15%.'],
    pick('A raise by a player who had yet to act belongs to the separate raise row.', 'Если игрок ещё не действовал на флопе, его рейз попадает в отдельную строку.'), ['raise_per_reply']);
  add('vs_open', bets, ['Replies to a first raise', 'Ответы на первый рейз'],
    pick('Split replies by the opener’s and responder’s positions. Open raises, steals and isolation raises qualify.',
      'Ответы группируются по позициям рейзера и отвечающего. Учитываются открытия, стилы и изоляционные рейзы.'),
    pick('Folds, calls, direct 3-bets or squeezes, separately', 'По отдельности фолды, коллы, прямые 3-беты или сквизы'),
    pick('Replies from players yet to invest voluntarily', 'Ответы игроков, ещё не вложивших фишки добровольно'), replies,
    [pick('50 replies include 7 reraises', 'Среди 50 ответов есть 7 ререйзов'), pick('Two follow a call', 'Два после колла'),
      pick('Direct 3-bet 5/50 = 10%. Squeeze 2/50 = 4%.', 'Прямой 3-бет 5/50 = 10%. Сквиз 2/50 = 4%.')],
    pick('A blind post is allowed. A limper responding to an isolation raise is excluded.', 'Постановка блайнда допустима. Лимпер, отвечающий на изоляционный рейз, исключается.'), ['vs_steal', 'vs_reraise'], undefined, ['squeeze', 'сквиз', '3-bet']);
  add('vs_steal', bets, ['Blind defence by steal size', 'Защита блайндов по размеру стила'],
    pick('Count blind replies to an unopened raise from CO, BTN or SB. Exclude heads-up tables.',
      'Считаются ответы блайндов на первое открытие без лимперов с CO, BTN или SB. Столы один на один исключаются.'),
    pick('Folds, calls or reraises separately', 'Отдельно фолды, коллы или ререйзы'), pick('Replies for this blind, opener and size', 'Ответы для этого блайнда, позиции открытия и размера'), replies,
    [pick('40 BB replies to CO opens', '40 ответов BB на открытия CO'), pick('24 folds, 12 calls and 4 raises', '24 фолда, 12 коллов и 4 рейза'), '60% + 30% + 10% = 100%.'],
    pick('Field includes CO opens here. The General steal total uses BTN and SB.', 'В «Поле» сюда входят и открытия CO. В основной таблице общий стил берёт BTN и SB.'), ['vs_open']);
  add('vs_reraise', bets, ['Original raiser facing a reraise', 'Ответ исходного рейзера на ререйз'],
    pick('Filter to the player whose raise was just reraised. Split replies by position.', 'Берём ответы игрока, чей рейз только что перебили. Группируем по позиции.'),
    pick('Folds, calls or further raises separately', 'По отдельности фолды, коллы или следующие рейзы'), pick('Replies from the prior raiser', 'Ответы предыдущего рейзера'), replies,
    [pick('50 replies to a 3-bet or squeeze', '50 ответов на 3-бет или сквиз'), pick('Five were 4-bets', 'Пять ответов 4-бетом'), '5 / 50 = 10%.'],
    pick('A cold caller’s next action does not enter the prior raiser’s sample. The higher reraise group includes 4-bets and above.',
      'Действие колд-коллера не попадает в выборку рейзера. Верхняя группа включает 4-беты и более высокие рейзы.'), ['vs_open', 'reshove']);

  const shown = pick('Separate turn and river by line, pot type and size. Use the hand category on the street in question on the first board.',
    'Тёрн и ривер рассматриваются отдельно по линии, типу банка и размеру. Категория руки берётся на выбранной улице первой доски.');
  add('known_bettors', bets, ['Bettors’ cards shown', 'Известные карты ставивших'],
    pick('What fraction of bets reveal the bettor’s cards and hand category at showdown?', 'Для какой доли ставок известны карты ставившего и категория руки при вскрытии?'),
    pick('Called bets without a raise where the bettor showed a classifiable hand', 'Ставки с коллом без рейза, когда ставивший показал руку с известной категорией'),
    pick('All bets in the selected group', 'Все ставки выбранной группы'), shown,
    [pick('100 bets, 45 called without a raise', '100 ставок, 45 получили колл без рейза'), pick('30 with known cards at showdown', '30 с известными картами на вскрытии'), '30 / 100 = 30%.'],
    pick('Immediate wins never show here. A bettor who folds on the river also drops out of the turn numerator.',
      'Мгновенные выигрыши здесь не раскрывают карты. Если ставивший сфолдил на ривере, его рука не входит в числитель тёрна.'), ['known_callers', 'strength_share'], undefined, ['shown', 'known', 'вскрытие']);
  add('known_callers', bets, ['Callers’ cards shown', 'Известные карты коллеров'],
    pick('Measure how often a call can be linked to known cards at showdown.', 'Показывает, для какой доли коллов известны карты на вскрытии.'),
    pick('Calls followed by a showdown with known cards and category', 'Коллы с последующим вскрытием, известными картами и категорией'),
    pick('All calls in the group', 'Все коллы группы'), shown,
    [pick('Two callers per bet on 20 bets', 'По два колла на каждую из 20 ставок'), pick('24 callers showed known hands', 'В 24 случаях руки коллеров известны'), '24 / 40 = 60%.'],
    pick('Multiple calls of one bet count separately. A caller who folds later stays in the denominator.', 'Несколько коллов одной ставки считаются отдельно. Коллер, который затем сфолдил, остаётся в знаменателе.'), ['known_bettors', 'strength_share']);
  add('strength_share', bets, ['Shown hand mix', 'Распределение показанных рук'],
    pick('Among shown hands, how common is a strength group such as top pair or an overpair?', 'Какую долю показанных рук составляет выбранная группа, например топ-пара или оверпара?'),
    pick('Shown hands in this group', 'Показанные руки этой группы'), pick('All classified hands shown on this side', 'Все показанные руки с категорией у выбранной стороны'), shown,
    [pick('40 shown hands from 120 bets', '40 показанных рук на 120 ставок'), pick('Eight top pairs and four overpairs', 'Восемь топ-пар и четыре оверпары'), '(8 + 4) / 40 = 30%.'],
    pick('A low pair with a draw stays in Pair below top. Under 20 shown hands the bar gives way to counts.',
      'Младшая пара с дро остаётся в группе пар ниже топ-пары. До 20 показанных рук вместо полосы выводятся счётчики.'), ['known_bettors', 'known_callers', 'nothing']);
  add('nothing', bets, ['Nothing at the river showdown', 'Без пары на вскрытии ривера'],
    pick('Count nut flush blockers, missed draws, ace high and other high cards in the river Nothing group.',
      'В группу «Ничего» на ривере входят блокер натсового флеша, незакрывшееся дро, туз-хай и другие старшие карты.'),
    pick('Shown hands in Nothing', 'Показанные руки группы «Ничего»'), pick('All classified river hands shown on this side', 'Показанные руки выбранной стороны с категорией на ривере'), shown,
    [pick('50 river hands shown', '50 показанных рук на ривере'), pick('Six missed draws and four other Nothing hands', 'Шесть незакрывшихся дро и ещё четыре руки группы «Ничего»'), '10 / 50 = 20%.'],
    pick('Weak pairs and hands that play the board are outside this group. The observed share cannot tell you how often an unseen bet was a bluff.',
      'Слабые пары и руки, где играет доска, сюда не входят. По этой доле нельзя узнать частоту блефа среди ставок без вскрытия.'), ['strength_share', 'river_nothing_bets_vs_fish'], undefined, ['weak', 'слабые руки', 'air', 'блеф']);

  const own = pick('The selected player’s decisions under the active filters. Totals pool the underlying counts.',
    'Решения выбранного игрока с текущими фильтрами. Для итога складываются исходные счётчики.');
  add('river_nothing_bets_vs_fish', audits, ['River bets with Nothing against a Fish', 'Ставки на ривере без пары против фиша'],
    pick('A cash river bet qualifies if at least one board is in Nothing and at least one Fish can still respond.',
      'В кэше нужна ставка на ривере, категория «Ничего» хотя бы на одной доске и хотя бы один фиш, который ещё может ответить.'),
    pick('Immediate wins through folds', 'Мгновенные выигрыши за счёт фолдов'), pick('Qualifying bets without another player already all-in', 'Подходящие ставки без соперника, уже находящегося в олл-ине'), own,
    [pick('22 bets, two with a player already all-in', '22 ставки, в двух уже есть игрок в олл-ине'), pick('Eight immediate wins', 'Восемь мгновенных выигрышей'), '8 / (22 − 2) = 40%.'],
    pick('The two excluded bets still count towards hand volume and winnings. Opening the list can also show bets against other player types.',
      'Две исключённые ставки остаются в числе рук и выигрыше. Список раздач может дополнительно показать ставки против других типов игроков.'), ['nothing', 'required_fold', 'audit_bb']);
  add('river_checkback_top_pair', audits, ['River check-back with top pair or better', 'Чек вдогонку с топ-парой или сильнее'],
    pick('After an opponent checks, the last player checks behind with top pair, an overpair or two pair or better.',
      'После чека соперника последний игрок чекает вдогонку с топ-парой, оверпарой или рукой от двух пар.'),
    pick('Winning showdowns after this check', 'Победы на вскрытии после такого чека'), pick('Showdowns after this check', 'Вскрытия после такого чека'), own,
    [pick('20 qualifying showdowns', '20 подходящих вскрытий'), pick('12 wins', '12 побед'), '12 / 20 = 60%.'],
    pick('All kickers qualify for top pair. A win after checking does not establish what an opponent would have called.',
      'Кикер топ-пары может быть любым. Победа после чека не показывает, какую ставку оплатил бы соперник.'), ['river_calls_by_size', 'audit_bb']);
  add('river_calls_by_size', audits, ['River calls won by size', 'Успешные коллы ривера по размеру ставки'],
    pick('Group calls by the original bet as a share of the pot before that bet.', 'Коллы группируются по отношению исходной ставки к банку до неё.'),
    pick('Calls won at showdown', 'Коллы с победой на вскрытии'), pick('All calls of a river bet in this band', 'Все коллы ставок ривера этого размера'), own,
    [pick('20 calls of half-pot bets', '20 коллов ставок в полбанка'), pick('Seven wins at showdown', 'Семь побед на вскрытии'), '7 / 20 = 35%.'],
    pick('An earlier call leaves the original price band intact. Calling a raise falls outside this card.',
      'Предыдущий колл сохраняет исходную группу размера. Колл рейза в карточку не входит.'), ['required_equity', 'audit_bb']);
  add('folds_to_delayed', audits, ['Fold to a delayed C-Bet', 'Фолд на отложенный контбет'],
    pick('In a single-raised pot the flop checks through. Count replies to the original raiser’s turn bet.',
      'В банке с одним рейзом флоп проходит без ставок. Считаем ответы на ставку префлоп-рейзера на тёрне.'),
    pick('Folds in N02 and N04', 'Фолды в N02 и N04'), pick('Opportunities in N02 and N04', 'Возможности в N02 и N04'), own,
    [pick('In position, 6 folds in 10 replies', 'В позиции 6 фолдов на 10 ответов'), pick('Out of position, 9 in 20', 'Без позиции 9 из 20'), '(6 + 9) / (10 + 20) = 50%.'],
    pick('In position the caller checked behind on the flop. Out of position the caller also checked the turn before facing the bet.',
      'В позиции коллер чекнул вдогонку на флопе. Без позиции он также чекнул на тёрне перед ставкой.'), ['audit_bb', 'wilson'], undefined, ['N02', 'N04', 'delayed cbet']);
  add('audit_bb', audits, ['Audit result per hand', 'Результат за раздачу в разборе'],
    pick('Pool the full hand results across the rows of an audit card.', 'Складываем полные результаты раздач по всем строкам одной карточки.'),
    pick('Net winnings in big blinds', 'Чистый выигрыш в больших блайндах'), pick('Hands on the card', 'Раздачи карточки'), own,
    [pick('10 hands won 8 bb in total', '10 раздач принесли 8 бб'), pick('30 more lost 4 bb in total', 'Ещё 30 раздач принесли убыток 4 бб'), pick('(8 − 4) / 40 = 0.1 bb per hand.', '(8 − 4) / 40 = 0,1 бб за раздачу.')],
    pick('From two hands the interval is the mean ± 1.96 × sample standard deviation / √n. The result includes chips invested before the measured decision.',
      'От двух рук интервал равен среднему ± 1,96 × выборочное стандартное отклонение / √n. В результате учтены фишки, вложенные до рассматриваемого решения.'),
    ['river_calls_by_size', 'wilson'], pick('Total bb / hands', 'Сумма в бб / раздачи'));

  const tour = pick('Tournament decisions by the responding player’s own starting stack. The view combines player types.',
    'Решения в турнирах группируются по начальному стеку отвечающего игрока. Типы соперников объединены.');
  add('open_shove', shoves, ['Calling an open shove', 'Колл открывающего пуша'],
    pick('The first raise is all-in before the responding seat makes its first preflop decision.', 'Первый рейз в раздаче сделан олл-ином до первого префлоп-решения отвечающего игрока.'),
    pick('Calls and raises on the first decision', 'Коллы и рейзы первым действием'), pick('First decisions facing the open shove', 'Первые решения против открывающего пуша'), tour,
    [pick('50 decisions against an open shove', '50 решений против открывающего пуша'), pick('Nine calls and one raise', 'Девять коллов и один рейз'), '(9 + 1) / 50 = 20%.'],
    pick('Compare who covered whom or separate bounty events. The bounty split uses event type and ignores the bounty amount.',
      'Можно разделить решения по тому, кто кого покрывал, или выделить турниры с наградами за выбивание. Сумма награды в расчёт не входит.'), ['reshove', 'wilson'], undefined, ['all-in', 'олл-ин', 'bounty', 'баунти']);
  add('reshove', shoves, ['Calling a re-shove', 'Колл репуша'],
    pick('Keep the original raiser’s response to an all-in 3-bet or squeeze.', 'Берётся ответ исходного рейзера на 3-бет или сквиз олл-ином.'),
    pick('Calls and further raises', 'Коллы и дальнейшие рейзы'), pick('Replies from the original raiser to a re-shove', 'Ответы исходного рейзера на репуш'), tour,
    [pick('40 openers faced a re-shove', 'В 40 случаях после открытия был репуш'), pick('12 continued', 'В 12 случаях игрок продолжил'), '12 / 40 = 30%.'],
    pick('An intervening caller who also faces the shove is outside the opener sample. Under 20 observations only the count appears.',
      'Коллер между открытием и пушем в выборку рейзера не попадает. До 20 наблюдений отображается только счётчик.'), ['open_shove', 'vs_reraise'], undefined, ['reshove', 'rejam']);
  add('wilson', 'reports/spot_tree', ['Wilson 95% interval', '95%-й интервал Уилсона'],
    pick('Show uncertainty around an observed proportion, including a sample with zero successes.', 'Показывает неопределённость наблюдаемой доли, в том числе при нуле успехов.'),
    pick('Hits k', 'Успехи k'), pick('Opportunities n', 'Возможности n'),
    pick('Use p = k/n and z = 1.96. With no opportunities there is no interval.', 'Берём p = k/n и z = 1,96. При нуле возможностей интервала нет.'),
    [pick('20 opportunities', '20 возможностей'), pick('No hits', 'Ни одного успеха'), pick('Observed 0%. The interval runs from 0% to about 16.1%.', 'Наблюдаем 0%. Интервал от 0% примерно до 16,1%.')],
    pick('Repeated observations from the same players can be correlated. The interval does not describe the spread of individual player rates.',
      'Решения одних и тех же игроков могут быть связаны. Интервал не описывает разброс частот между отдельными игроками.'),
    ['pooled_rate', 'top_five'], '100 × (p + z²/(2n) ± z√(p(1−p)/n + z²/(4n²))) / (1 + z²/n), %', ['CI', 'confidence interval', 'доверительный интервал']);
  return stats;
}
