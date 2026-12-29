import registry from './registry.json';
import type { OpenStat } from './types';

// Reports attaches a street to a key at the selected point. Document the rule
// once, including the legacy first-decision filters still accepted by saved spots.
export function continuationStats(ru: boolean): OpenStat[] {
  const local = (en: string, translation: string) => ru ? translation : en;
  const stats: OpenStat[] = [];
  const nextSample = local('Use the player’s first action after the selected point, on the requested street. At hand start use the first preflop action. Count each eligible hand once.',
    'Берём первое действие игрока после выбранной точки, если оно на нужной улице. В начале раздачи берём первое действие на префлопе. Одна подходящая рука даёт одну возможность.');
  const facedSample = local('Read opponents’ replies up to the player’s next action or the end of the hand. An immediate check by the player moves the starting point to that check. Count each eligible hand once.',
    'Смотрим ответы соперников до следующего действия игрока или конца руки. Если сразу после выбранного действия сам игрок чекает, отсчёт начинается от этого чека. Каждая подходящая рука учитывается один раз.');
  const startSample = local('Before the player’s first preflop action, ignore folds. Skip hands with no such action or no chips left after forced bets. At most one starting situation matches.',
    'Смотрим на префлоп до первого действия игрока, пропуская фолды. Без своего действия или с нулевым стеком после обязательных ставок рука не входит. Подходит максимум одна стартовая ситуация.');

  type Row = {
    source: 'decisions' | 'answers' | 'situation';
    key: string;
    caption: string;
    title: string;
    numerator: string;
    denominator: string;
    note: string;
    example: string;
    alternative?: string;
    related: string[];
  };
  function add(row: Row) {
    const next = row.source === 'decisions';
    const start = row.source === 'situation';
    const section = next ? 'next' : 'faced';
    const id = section + '.' + row.key;
    const group = next ? local('Next Actions', 'Следующие действия') : local('Faced Next', 'Действия соперников');
    const description = start ? row.numerator : local('How often ', 'Как часто ') + row.numerator + '.';
    const sample = start ? startSample : next ? nextSample : facedSample;
    const test = start ? 'reports_faced_start' : next ? 'reports_next_rules' : 'next_faced_actions_behaviour';
    stats.push({
      id, rowId: id, rowTitle: row.title, slug: id.replace(/[._]/g, '-'), title: row.title,
      kind: 'reference', section, group, column: 'Total',
      description, notes: [row.note], numerator: row.numerator, denominator: row.denominator, sample,
      formula: start ? local('Count hands matching this starting situation', 'Число рук с этой стартовой ситуацией')
        : local('100 × matching hands / eligible hands, %', '100 × число случаев / число возможностей, %'),
      aliases: [row.caption, row.key, section, group], rules: [], version: registry.version,
      code: 'backend/app/reports/spotkit/' + row.source + '.py',
      test: 'backend/tests/test_' + test + '.py',
      related: row.related.map(key => section + '.' + key), prompt: '',
      examples: [{ steps: row.example.split(' → '), effect: start ? 'input' : 'case', explanation: row.numerator },
        ...(row.alternative ? [{
          steps: row.alternative.split(' → '), effect: 'miss' as const,
          explanation: local('The player had the same choice and took another action.', 'При том же выборе игрок принял другое решение.'),
        }] : [])],
    });
  }

  const actions = {
    fold: ['Fold', 'Фолд', 'folds', 'фолдит'], call: ['Call', 'Колл', 'calls', 'коллирует'],
    raise: ['Raise', 'Рейз', 'raises', 'повышает'], check: ['Check', 'Чек', 'checks', 'чекает'],
    bet: ['Bet', 'Ставка', 'bets', 'ставит'],
  };
  type Action = keyof typeof actions;
  const paid: Action[] = ['fold', 'call', 'raise'];
  const free: Action[] = ['check', 'raise'];
  const post: Action[] = ['check', 'bet'];
  function family(choices: Action[], key: string, en: string, translation: string, context: string, sample: string,
    note: string, example: string, shared = false) {
    const keys = choices.map(action => key.replace('*', action));
    choices.forEach((action, i) => {
      const [name, label, verb, verbRu] = actions[action];
      const caption = en.replace('*', name);
      const title = local(caption, translation.replace('*', label));
      const numerator = local('the player ' + verb, 'игрок ' + verbRu) + ' ' + context;
      const other = actions[choices[(i + 1) % choices.length]];
      const denominator = shared ? sample : sample + local(' Count only decisions offering this action.', ' Учитываются только решения, где это действие доступно.');
      add({
        source: 'decisions', key: keys[i], caption, title, numerator, denominator, note,
        example: example + ' → ' + local('Player ' + verb, 'Игрок ' + verbRu),
        alternative: example + ' → ' + local('Player ' + other[2], 'Игрок ' + other[3]),
        related: keys.filter(other => other !== keys[i]),
      });
    });
  }

  family(paid, '*_vs_limp', 'Facing Limp · *', 'Против лимпа · *',
    local('facing one limp with chips to call', 'против одного лимпа с доплатой'),
    local('First preflop decisions owing chips after exactly one call, including a small blind facing a limp.',
      'Первые решения на префлопе после одного колла, когда нужно доплатить. Включают решение SB против лимпа.'),
    local('All three rows share this sample. Even a short stack that can only call or fold counts for Raise. Another voluntary entry removes the hand.',
      'Все три строки используют одну выборку. Короткий стек, которому доступны лишь колл и фолд, входит и в знаменатель рейза. Второй добровольный вход исключает руку.'),
    local('UTG limps → MP owes 1 bb', 'UTG лимпит → MP нужно доплатить 1 бб'), true);

  for (const sb of [false, true]) {
    family(free, sb ? '*_vs_sb_complete' : '*_vs_bb_limp',
      sb ? 'BB vs SB Complete · *' : 'BB vs Limp · *',
      sb ? 'BB против комплита SB · *' : 'BB против лимпа · *',
      sb ? local('in the BB after the SB completes', 'на BB после комплита SB')
        : local('in the BB against one non-blind limp', 'на BB против одного лимпа вне блайндов'),
      sb ? local('BB checks or raises with both options open after the SB alone completes, including heads-up.',
        'Решения BB с выбором между чеком и рейзом после единственного комплита SB, в том числе один на один.')
        : local('BB checks or raises with both options open after one non-blind limp and a fold by the SB.',
          'Решения BB с выбором между чеком и рейзом после одного лимпа вне блайндов и фолда SB.'),
      local('Both rows use the same decisions. A forced check, a fold when checking was free or a second caller belongs to neither row.',
        'У двух строк одна выборка. Вынужденный чек, фолд при бесплатном чеке или второй коллер исключают руку из обеих строк.'),
      sb ? local('SB completes → BB can raise', 'SB доставляет → BB может повысить')
        : local('BTN limps → SB folds → BB can raise', 'BTN лимпит → SB фолдит → BB может повысить'), true);
  }

  family(paid, '*_vs_raise', '* vs. Raise', '* против рейза',
    local('in direct response to a raise', 'в ответ на один рейз'),
    local('Direct replies to one raise at hand start or after the player’s own action on the same street.',
      'Прямые ответы на один рейз в начале раздачи или после своего действия на той же улице.'),
    local('Folds in between are fine. A cold call after a 3-bet breaks the sequence. Without a legal reraise only Call and Fold remain.',
      'Промежуточные фолды допустимы. Колд-колл после 3-бета прерывает линию. Если ререйз недоступен, остаются только колл и фолд.'),
    local('Player opens to 3 bb → CO reraises to 9 bb → Everyone else folds',
      'Игрок открывает до 3 бб → CO повышает до 9 бб → Остальные фолдят'));
  family(paid, '*_vs_bet', '* vs. Bet', '* против ставки',
    local('in direct response to a bet', 'в ответ на ставку'),
    local('Replies to a bet after the player checks or faces a lead on the next street after a call or checks.',
      'Ответы на ставку после своего чека или на ставку на следующей улице после колла или чеков.'),
    local('A call or raise in between breaks the direct reply. When starting from an opponent’s action, that opponent must make the next-street bet.',
      'Колл или рейз до игрока прерывает прямой ответ. Если выбрано действие соперника, на следующей улице ставить должен именно он.'),
    local('Player checks the flop → BTN bets 3 bb', 'Игрок чекает флоп → BTN ставит 3 бб'));
  family(paid, '*_vs_call', '* vs. Call', '* против колла',
    local('after one preflop call', 'после одного префлоп-колла'),
    local('Saved preflop filters for a first decision after exactly one call, including a blind completion.',
      'Сохранённые фильтры первых префлоп-решений после одного колла, включая комплит блайнда.'),
    local('The old Raise filter covers paid decisions and free blind options. New splits separate these situations and use a shared sample per group.',
      'Старый фильтр рейза объединяет решения с доплатой и бесплатную опцию на блайнде. Новая разбивка разделяет ситуации и задаёт общую выборку внутри каждой группы.'),
    local('UTG limps → MP owes 1 bb', 'UTG лимпит → MP нужно доплатить 1 бб'));
  family(post, '*_vs_call', '* vs. Call', '* после колла соперника',
    local('on the next street against a single caller', 'на следующей улице против одного коллера'),
    local('First decisions on the next street after exactly one call of the player’s bet or raise, with no bet ahead.',
      'Первые решения на следующей улице после ровно одного колла ставки или рейза игрока, когда до него никто не поставил.'),
    local('Two callers or a lead on the next street remove the hand. An overcall after the player’s own call does not qualify.',
      'Два коллера или ставка до игрока на следующей улице исключают руку. Оверколл после собственного колла игрока не подходит.'),
    local('Player opens → Only BB calls → BB checks the flop', 'Игрок открывается → Только BB коллирует → BB чекает флоп'));
  family(post, '*', '*', '*',
    local('with nothing to call', 'без ставки перед собой'),
    local('Decisions with no wager to call, including the next street after closing the action with a call.',
      'Решения без доплаты, включая выход на следующую улицу после замыкающего колла.'),
    local('After the player’s own aggression and one call, use the dedicated Check or Bet vs. Call rows. On preflop a free blind option offers a check or raise.',
      'После собственной агрессии и одного колла работают отдельные строки чека и ставки после колла. На префлопе бесплатная опция блайнда даёт выбор чека или рейза.'),
    local('BTN opens → Player closes preflop with a BB call → Flop', 'BTN открывается → Игрок на BB закрывает префлоп коллом → Флоп'));
  family(paid, '*', '*', '*',
    local('at the first eligible decision', 'при первом подходящем решении'),
    local('First preflop decisions with no voluntary investment ahead, or direct decisions after a selected opponent action on the same street.',
      'Первые решения на префлопе без добровольного входа до игрока или прямые решения после выбранного действия соперника на той же улице.'),
    local('A call, bet or raise between the selected opponent and the player breaks the line. After one entry at hand start, use the corresponding response rows.',
      'Колл, ставка или рейз между выбранным соперником и игроком прерывает линию. При одном входе до первого хода игрока используйте соответствующие строки ответов.'),
    local('All fold to the player on the button', 'Все фолдят до игрока на баттоне'));
  family(paid, 'limp_*', 'Limp *', 'Лимп · *',
    local('at the next preflop decision after limping', 'при следующем решении на префлопе после лимпа'),
    local('The player’s next preflop actions after their own limp. Every reply enters all three denominators.',
      'Следующие действия игрока на префлопе после собственного лимпа. Каждый ответ входит в знаменатели всех трёх строк.'),
    local('No second preflop action means no opportunity. Unlike a direct response to a raise, this row allows additional actions in between.',
      'Без второго действия на префлопе нет возможности. В отличие от прямого ответа на рейз, здесь допустимы другие действия между лимпом и ответом.'),
    local('Player limps → MP raises to 4 bb → Others fold', 'Игрок лимпит → MP повышает до 4 бб → Остальные фолдят'), true);

  function answer(key: string, caption: string, label: string, numerator: string, denominator: string, note: string, example: string, ...related: string[]) {
    add({ source: 'answers', key, caption, title: local(caption, label), numerator, denominator, note, example, related });
  }

  answer('all_fold', 'All Villains Fold', 'Все соперники фолдят',
    local('all replies on the starting street are folds', 'все ответы на исходной улице — фолды'),
    local('Hands with at least one opponent reply on that street.', 'Раздачи хотя бы с одним ответом соперника на этой улице.'),
    local('A check also breaks the sequence. A reply only on a later street gives no opportunity.',
      'Даже чек прерывает серию фолдов. Если первый ответ пришёл лишь на следующей улице, возможности нет.'),
    local('BTN opens → SB folds → BB folds', 'BTN открывается → SB фолдит → BB фолдит'), 'one_call', 'villain_raise');
  answer('villain_bet', 'Villain Bet', 'Ставка соперника',
    local('an opponent bets first and nobody calls or raises before the player acts', 'соперник ставит первым, до хода игрока нет коллов и рейзов'),
    local('Such postflop leads plus sequences with no aggression where an opponent could bet. Earlier streets after the selected point must have no new investment.',
      'Такие ставки постфлоп и линии без агрессии, где соперник мог поставить. На более ранних улицах после выбранной точки не должно быть новых вложений.'),
    local('A bet followed by a call before the player acts is excluded entirely. A forced check cannot supply a betting opportunity.',
      'Если до игрока ставку заколлировали, рука не входит даже в знаменатель. Вынужденный чек не создаёт возможности поставить.'),
    local('BB closes preflop with a call → BB checks the flop → BTN bets', 'BB закрывает префлоп коллом → BB чекает флоп → BTN ставит'),
    'villains_check', 'villain_raise');
  answer('villain_raise', 'Villain Raise', 'Рейз соперника',
    local('the first opponent to call or raise chooses a raise', 'первый продолживший соперник повышает'),
    local('Preflop or facing a wager postflop, the first caller or raiser must be able to raise. With neither, at least one responder must have been able to raise.',
      'На префлопе или против ставки постфлоп первый коллер или рейзер должен иметь возможность повысить. Если их нет, такая возможность нужна хотя бы у одного ответившего.'),
    local('A short all-in call with no raise available removes the hand. A later squeeze cannot replace the first call.',
      'Короткий колл олл-ин без возможности рейза исключает руку. Поздний сквиз не заменяет первый колл.'),
    local('Player bets the flop → CO folds → BTN raises', 'Игрок ставит на флопе → CO фолдит → BTN повышает'), 'villain_squeeze', 'villain_3bet');
  answer('villain_squeeze', 'Villain Squeeze', 'Сквиз соперника',
    local('an eligible opponent reraises after a raise and a call', 'подходящий соперник повышает после рейза и колла'),
    local('Hands after the player’s preflop call or raise where an opponent, acting for the first time, faces exactly one raise followed by at least one call and can reraise.',
      'Руки после префлоп-колла или рейза игрока, где соперник на первом ходу видит ровно один рейз, затем хотя бы один колл и может повысить.'),
    local('One P24 opportunity per hand. A limp before the raise cannot replace a call after it. A later 4-bet preserves the squeeze.',
      'Одна возможность P24 на руку. Лимп до рейза не заменяет колл после него. Следующий 4-бет не отменяет сквиз.'),
    local('UTG opens → MP calls → CO squeezes → BTN cold 4-bets',
      'UTG открывается → MP коллирует → CO сквизит → BTN ставит холодный 4-бет'), 'villain_raise', 'villain_3bet');

  const counts = [
    ['one_call', 'One Villain Call', 'Один коллер', 'MP'],
    ['two_calls', 'Two Villains Call', 'Два коллера', 'MP, CO'],
    ['three_calls', 'Three Villains Call', 'Три коллера', 'MP, CO, BTN'],
    ['four_plus_calls', 'At Least Four Villains Call', 'Четыре и более коллеров', 'MP, CO, BTN, SB'],
  ];
  counts.forEach(([key, caption, label, seats], i) => {
    const n = i + 1;
    const callers = [
      local('exactly one opponent calls', 'коллирует ровно один соперник'),
      local('exactly two opponents call', 'коллируют ровно два соперника'),
      local('exactly three opponents call', 'коллируют ровно три соперника'),
      local('at least four opponents call', 'коллируют четыре соперника или больше'),
    ];
    answer(key, caption, label,
      callers[i],
      local('The first reply on the street faces a price. At least ' + n + ' opponent ' + (n === 1 ? 'action is' : 'actions are') + ' recorded before the player acts again, including folds and later streets.',
        'При первом ответе на улице нужно доплатить. Минимум действий соперников до следующего хода игрока — ' + n + ', включая фолды и следующие улицы.'),
      local('Count calls on the starting street only. A bet or raise before the fourth call cancels every caller-count hit. The fourth call locks in 4+, even before a squeeze.',
        'Коллы считаются только на исходной улице. Ставка или рейз до четвёртого колла исключают попадание во все группы коллеров. Четвёртый колл фиксирует 4+ даже перед сквизом.'),
      local('UTG opens → ' + seats + (n === 1 ? ' calls' : ' call') + ' → Everyone else folds',
        'UTG открывается → ' + seats + (n === 1 ? ' коллирует' : ' коллируют') + ' → Остальные фолдят'),
      ...counts.map(row => row[0]).filter(other => other !== key));
  });

  answer('villains_check', 'Villains Check', 'Соперники чекают',
    local('every opponent action on the measured street is a check', 'все действия соперников на выбранной улице — чеки'),
    local('At least one reply on the measured street. On the starting street nobody must owe chips initially. On later streets use the replies before the player acts.',
      'Нужен хотя бы один ответ на выбранной улице. На исходной улице в начале не должно быть доплаты. На следующих улицах берутся ответы до хода игрока.'),
    local('Any non-check, including a fold, prevents a hit. A preflop call does not erase checks on the flop.',
      'Любое другое действие, даже фолд, не даёт попадания. Префлоп-колл не отменяет чеки на флопе.'),
    local('BTN opens → BB calls → BB checks the flop before BTN acts', 'BTN открывается → BB коллирует → На флопе BB чекает до хода BTN'), 'villain_bet');
  answer('villain_3bet', 'Villain 3-Bet', '3-бет соперника',
    local('an opponent reraises the player’s open', 'соперник переставляет открытие игрока'),
    local('The player opens preflop after folds only and at least one opponent can raise.', 'Игрок первым открывается рейзом на префлопе, хотя бы один соперник может повысить.'),
    local('A check by a posted blind or a limp before the open excludes it. A caller before the 3-bet is allowed.',
      'Чек поставившего блайнд или лимп до открытия исключают руку. Колл до 3-бета допускается.'),
    local('UTG opens → CO calls → BTN 3-bets', 'UTG открывается → CO коллирует → BTN делает 3-бет'), 'villain_raise', 'villain_squeeze');
  answer('villain_open_4bet', 'Villain Open 4-Bet', 'Холодный 4-бет соперника',
    local('the first reraise comes from a player new to the pot', 'первым переставляет новый участник банка'),
    local('After the player’s 3-bet, at least one opponent who had not called or raised before it can raise.',
      'После 3-бета игрока может повысить хотя бы один соперник, который до 3-бета не коллировал и не рейзил.'),
    local('A cold call in between is allowed. A 4-bet by the original opener is a miss when a cold 4-bet was possible.',
      'Промежуточный колд-колл допустим. Если холодный 4-бет был возможен, а переставил сам опенрейзер, засчитывается лишь возможность.'),
    local('UTG opens → CO 3-bets → BTN 4-bets', 'UTG открывается → CO делает 3-бет → BTN делает 4-бет'), 'villain_raise', 'villain_open_call');
  for (const raise of [false, true]) {
    answer(raise ? 'villain_limp_raise' : 'villain_limp_call',
      raise ? 'Villain Limp-Raise' : 'Villain Limp-Call', raise ? 'Лимп-рейз соперника' : 'Лимп-колл соперника',
      raise ? local('the first continuing limper raises', 'первый продолживший лимпер повышает')
        : local('the first continuing limper calls', 'первый продолживший лимпер коллирует'),
      local('Hands after the player isolates one or more limpers and at least one limper replies, even with a fold. A blind completion before the raise removes the hand.',
        'Руки после изоляции одного или нескольких лимперов, когда хотя бы один из них отвечает, даже фолдом. Комплит блайнда до рейза исключает руку.'),
      local('A cold reraise before the first limper replies excludes the hand. If one limper calls and another raises, only the call counts.',
        'Холодный ререйз до первого ответа лимпера исключает руку. Если один лимпер коллирует, а другой повышает, засчитывается только колл.'),
      local('UTG limps → MP raises → Others fold → UTG ' + (raise ? 'reraises' : 'calls'),
        'UTG лимпит → MP повышает → Остальные фолдят → UTG ' + (raise ? 'переставляет' : 'коллирует')),
      raise ? 'villain_limp_call' : 'villain_limp_raise', 'villain_open_call');
  }
  answer('villain_open_call', 'Villain Open Call', 'Колд-колл соперника',
    local('the first non-fold reply is a cold call', 'первый ответ без фолда — колд-колл'),
    local('After the player raises preflop, at least one reply comes from an opponent who had not voluntarily invested before the raise.',
      'После префлоп-рейза игрока хотя бы один ответ приходит от соперника, который до рейза не вкладывался добровольно.'),
    local('Blind posts alone do not count as prior investment. A limper calling the raise cannot be the cold caller.',
      'Обязательный блайнд не считается добровольным вложением. Колл рейза лимпером не считается колд-коллом.'),
    local('UTG opens → MP folds → CO calls', 'UTG открывается → MP фолдит → CO коллирует'), 'villain_limp_call', 'villain_raise');

  // At hand start faced_row returns BOTH for the one matched category and
  // NOT_IN elsewhere. Its split contains result columns, not an action rate.
  function start(key: string, caption: string, label: string, numerator: string, note: string, example: string, ...related: string[]) {
    add({
      source: 'situation', key, caption, title: local(caption, label), numerator, note, example, related,
      denominator: local('Only matching hands enter this row. The report does not divide by all starting hands.',
        'В строку входят только совпадения. В отчёте нет деления на все стартовые руки.'),
    });
  }

  start('unopened', 'Unopened', 'Неоткрытый банк',
    local('Nobody acted before the player except to fold.', 'До игрока были только фолды или он ходит первым.'),
    local('A check before the player gives Posted Blind instead. A walk with no BB decision gives no row.',
      'При чеке до игрока выбирается строка выставленного блайнда. Если все сбросили до BB и он не действовал, строки нет.'),
    local('Everyone folds to BTN → BTN acts', 'Все фолдят до BTN → Ход BTN'), 'posted_blind', 'one_limp');
  start('one_limp', 'One Limp', 'Один лимп',
    local('One player without a prior blind contribution calls. Nobody raises.', 'Один игрок без ранее внесённого блайнда коллирует. Рейзов нет.'),
    local('A blind completion is separate. A second limper moves the hand to 2+ Limps.',
      'Комплит блайнда учитывается отдельно. Со вторым лимпером рука переходит в группу двух и более лимпов.'),
    local('UTG limps → MP acts', 'UTG лимпит → Ход MP'), 'two_plus_limps', 'open_complete');
  start('two_plus_limps', '2+ Limps', 'Два и более лимпа',
    local('At least two entries without a raise, ending in a call.', 'Не менее двух входов без рейза, последний вход — колл.'),
    local('No blind completion is allowed. Effective bets can join this sequence, which is marked at the second entry even with more limpers.',
      'Комплит блайнда исключает руку. В цепочку могут входить действия, распознанные как ставки. Точка отсчёта — второй вход даже при трёх лимперах.'),
    local('UTG limps → MP calls → CO acts', 'UTG лимпит → MP коллирует → Ход CO'), 'one_limp', 'limp_and_raise');
  start('posted_blind', 'Posted Blind', 'Чек после выставленного блайнда',
    local('One or more checks and no voluntary investment precede the player.', 'До игрока есть один или несколько чеков без добровольных вложений.'),
    local('The post alone is insufficient. A raise after a posted blind checks also falls outside Open Raise.',
      'Одного внесённого блайнда недостаточно. Рейз после чека выставившего блайнд не считается и обычным открытием.'),
    local('MP posts a live blind → UTG folds → MP checks → CO acts',
      'MP выставляет живой блайнд → UTG фолдит → MP чекает → Ход CO'), 'unopened', 'open_raise');
  start('open_raise', 'Open Raise', 'Один опенрейз',
    local('The first non-fold action is a raise short of all-in, with no call or reraise before the player.',
      'Первое действие без фолда — рейз не на весь стек. До игрока нет колла или ререйза.'),
    local('A check before the raise excludes the hand. An opening shove has its own row.',
      'Чек перед рейзом исключает руку. Для открытия олл-ином есть отдельная строка.'),
    local('UTG opens to 3 bb with 100 bb → MP acts', 'UTG со стеком 100 бб открывается до 3 бб → Ход MP'),
    'open_raise_allin', 'raise_and_call', 'open_raise_3bet');
  start('open_raise_3bet', 'Open Raise and 3-Bet', 'Опенрейз и 3-бет',
    local('An opening raise and a direct 3-bet precede the player.', 'Перед игроком были открытие рейзом и прямой 3-бет.'),
    local('An intervening caller makes the reraise a squeeze. A cold call after the 3-bet also breaks the sequence.',
      'Колл между рейзами превращает ререйз в сквиз. Колд-колл после 3-бета тоже прерывает эту линию.'),
    local('UTG opens → MP 3-bets → CO acts', 'UTG открывается → MP делает 3-бет → Ход CO'),
    'open_raise', 'raise_and_call');
  start('raise_and_call', '1 Raise and 1 Call', 'Рейз и один колл',
    local('An opening raise is followed by exactly one call before the player.', 'Перед игроком были открытие рейзом и ровно один колл.'),
    local('Another caller moves the hand to a different group. A reraise excludes it.', 'С ещё одним коллером меняется группа. Ререйз исключает руку.'),
    local('UTG opens → MP calls → CO acts', 'UTG открывается → MP коллирует → Ход CO'), 'raise_and_calls', 'open_raise');
  start('raise_and_calls', '1 Raise and 2 or 3 Calls', 'Рейз и два или три колла',
    local('An opening raise is followed by two or three calls before the player.', 'После открытия рейзом до игрока были два или три колла.'),
    local('The second call marks this situation. Four calls or a reraise take the hand out of the group.',
      'Точка отсчёта — второй колл. Четыре колла или ререйз исключают руку из группы.'),
    local('UTG opens → MP and CO call → BTN acts', 'UTG открывается → MP и CO коллируют → Ход BTN'), 'raise_and_call', 'open_raise');
  start('open_raise_allin', 'Open Raise All-in', 'Открытие олл-ином',
    local('The first non-fold action is an all-in raise with no intervening call or reraise.',
      'Первое действие без фолда — рейз олл-ин. До игрока нет колла или ререйза.'),
    local('The opener must be all-in. Covering the player with chips left behind is insufficient.',
      'Опенрейзер должен поставить весь стек. Если ставка покрывает игрока, но у рейзера остались фишки, этого недостаточно.'),
    local('UTG shoves 20 bb → MP acts', 'UTG идёт олл-ин 20 бб → Ход MP'), 'open_raise', 'open_raise_3bet');
  start('limp_and_raise', '1 Limp and Raise', 'Один лимп и рейз',
    local('One call is followed by one raise before the player.', 'Перед игроком были один колл и следующий за ним рейз.'),
    local('The raise marks the situation. A second limper or a call after the raise breaks the pattern.',
      'Точка отсчёта — рейз. Второй лимпер или колл после рейза исключают руку.'),
    local('UTG limps → MP isolates → CO acts', 'UTG лимпит → MP изолирует → Ход CO'), 'one_limp', 'open_raise');
  start('open_complete', 'Open Complete On Blinds', 'Комплит на блайндах',
    local('The only call completes a posted blind and leaves the player nothing to pay.',
      'Единственный колл дополняет выставленный блайнд. Игроку не нужно доплачивать.'),
    local('A call without a posted blind is a limp. A completion that still leaves chips to call does not qualify.',
      'Колл без выставленного блайнда относится к лимпам. Если после комплита игроку всё ещё нужно доплатить, рука не подходит.'),
    local('All fold to SB → SB completes → BB can check', 'Все фолдят до SB → SB доставляет → BB может чекнуть'), 'one_limp', 'posted_blind');
  return stats;
}
