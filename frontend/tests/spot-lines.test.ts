/**
 * The spot map's lines in letters and words (docs/specs/MODERN-UI.md "Spots" › "Lines"). Our own
 * notation, not checked against Hand2Note: the cases are the spec's examples.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { installLocale } from '../src/lib/i18n';
import ru from '../src/lib/i18n/ru';
import type { LineRate } from '../src/lib/focus/types';
import {
  STREET_OF_DIM, heroWords, isGroupDim, isLineDim, lineContinues, lineEnd, lineEndWords, lineLetters,
  lineWords, moreWords, multiwayWords, nextStreet, parseLine, rateWords,
} from '../src/lib/spots/lines';

afterEach(() => installLocale('en', {}));

function rate(over: Partial<LineRate>): LineRate {
  return { hits: 52, opps: 100, pct: 52, ci: null, of: '', who: 'you', field: null, ...over };
}

const field = (value: number | null) => ({ hits: 41, opps: 100, pct: value, ci: null, coverage: 1 });

describe('parseLine', () => {
  it('reads your tokens uppercase and theirs lowercase', () => {
    assert.deepEqual(parseLine('XbC'), {
      multiway: false,
      prefix: false,
      special: null,
      tokens: [{ you: true, act: 'x' }, { you: false, act: 'b' }, { you: true, act: 'c' }],
    });
  });
  it('reads the multiway mark and a prefix', () => {
    const line = parseLine('mxB*');
    assert.equal(line?.multiway, true);
    assert.equal(line?.prefix, true);
    assert.deepEqual(line?.tokens.map((x) => x.you), [false, true]);
  });
  it('reads the special keys', () => {
    for (const key of ['A', 'none', 'more', 'other'] as const) {
      assert.deepEqual(parseLine(key), { multiway: false, tokens: [], prefix: false, special: key });
    }
  });
  it('refuses a key no line has', () => {
    for (const key of ['', 'm', 'XzC', 'X/b', 'X b', 'Mx', '*', 'X**']) assert.equal(parseLine(key), null, key);
  });
});

describe('lineLetters', () => {
  it('joins the tokens with a middle dot, case kept', () => {
    assert.equal(lineLetters('XbC'), 'X·b·C');
    assert.equal(lineLetters('xX'), 'x·X');
    assert.equal(lineLetters('Xx'), 'X·x');
    assert.notEqual(lineLetters('xX'), lineLetters('Xx'));
  });
  it('leaves the m to its chip, unless asked', () => {
    assert.equal(lineLetters('mXbC'), 'X·b·C');
    assert.equal(lineLetters('mXbC', { multiway: true }), '3+ X·b·C');
    assert.equal(lineLetters('XbC', { multiway: true }), 'X·b·C');
  });
  it('marks a prefix and keeps A', () => {
    assert.equal(lineLetters('XbR*'), 'X·b·R…');
    assert.equal(lineLetters('A'), 'A');
    assert.equal(lineLetters('none'), '');
    assert.equal(lineLetters('more'), '');
    assert.equal(lineLetters('?'), '');
  });
});

describe('lineWords', () => {
  it('says your first action alone, then each pair, then their answer', () => {
    assert.equal(lineWords('XbC', 'flop'), 'Check, they bet, you call');
    assert.equal(lineWords('xB', 'flop'), 'They check, you bet');
    assert.equal(lineWords('xBf', 'turn'), 'They check, you bet, they fold');
    assert.equal(lineWords('Bf', 'flop'), 'Bet, they fold');
    assert.equal(lineWords('XbRc', 'flop'), 'Check, they bet, you raise, they call');
    assert.equal(lineWords('BrRr', 'flop'), 'Bet, they raise, you raise, they re-raise');
    assert.equal(lineWords('bF', 'river'), 'They bet, you fold');
  });
  it('keeps a check behind and drops nothing else after a check', () => {
    assert.equal(lineWords('Xx', 'flop'), 'Check, they check behind');
    assert.equal(lineWords('xX', 'flop'), 'They check, you check');
  });
  it('says the same words on a multiway street (the chip says 3+)', () => {
    assert.equal(lineWords('mXbC', 'flop'), lineWords('XbC', 'flop'));
    assert.equal(multiwayWords(), 'against 2+ players; the strongest answer');
  });
  it('reads preflop from your first decision', () => {
    assert.equal(lineWords('R', 'preflop'), 'Raise');
    assert.equal(lineWords('RrC', 'preflop'), 'Raise, they raise, you call');
    assert.equal(lineWords('F', 'preflop'), 'Fold');
  });
  it('words the special keys', () => {
    assert.equal(lineWords('A', 'turn'), 'All in: no decisions left');
    assert.equal(lineWords('none', 'preflop'), 'No decision (walk)');
    assert.equal(lineWords('more', 'flop'), 'Other lines');
    assert.equal(moreWords(4), 'Other lines (4)');
  });
  it('reads group prefixes', () => {
    assert.equal(lineWords('xB*', 'flop'), 'They check, you bet');
    assert.equal(lineWords('b*', 'flop'), 'They bet');
  });
  it('words every pair in Russian, letters kept Latin', () => {
    installLocale('ru', ru);
    assert.equal(lineWords('XbC', 'flop'), 'Чек, они ставят, вы коллируете');
    assert.equal(lineWords('xBf', 'flop'), 'Они чекают, вы ставите, они фолдят');
    assert.equal(lineLetters('XbC'), 'X·b·C');
    for (const their of 'xbcrf') {
      for (const you of 'XBCRF') {
        const words = lineWords(`${their}${you}`, 'flop');
        assert.match(words, /[а-яё]/i, `${their}${you}: ${words}`);
      }
    }
    for (const key of ['X', 'B', 'C', 'R', 'F', 'Bf', 'Bc', 'Br', 'Rr', 'Xx', 'A', 'more', 'b*']) {
      assert.match(lineWords(key, 'flop'), /[а-яё]/i, key);
    }
    assert.match(multiwayWords(), /[а-яё]/i);
  });
});

describe('heroWords', () => {
  it('joins your actions with a dash', () => {
    assert.equal(heroWords('XbC'), 'check-call');
    assert.equal(heroWords('XbF'), 'check-fold');
    assert.equal(heroWords('XbRc'), 'check-raise');
    assert.equal(heroWords('Bf'), 'bet');
    assert.equal(heroWords('BrF'), 'bet-fold');
    assert.equal(heroWords('bC'), 'call');
  });
  it('qualifies where the letters differ', () => {
    assert.equal(heroWords('xX'), 'check behind');
    assert.equal(heroWords('Xx'), 'check');
    assert.equal(heroWords('xB'), 'bet after a check');
    assert.equal(heroWords('xBrC'), 'bet-call after a check');
    assert.equal(heroWords('B'), 'bet');
    assert.notEqual(heroWords('xB'), heroWords('B'));
    assert.equal(heroWords('mXbC'), 'check-call vs 2+');
  });
  it('reads a prefix as its key and words the special keys', () => {
    assert.equal(heroWords('XbR*'), 'check-raise');
    assert.equal(heroWords('A'), 'all in');
    assert.equal(heroWords('none'), 'walk');
    assert.equal(heroWords('more'), 'other lines');
    assert.equal(heroWords('b*'), 'they bet');
    assert.equal(heroWords('X/b'), 'X/b');
  });
  it('words them in Russian', () => {
    installLocale('ru', ru);
    assert.equal(heroWords('XbC'), 'чек-колл');
    assert.equal(heroWords('xX'), 'чек в ответ');
    assert.equal(heroWords('xB'), 'бет после чека');
    assert.equal(heroWords('mXbC'), 'чек-колл против 2+');
  });
});

describe('lineEnd', () => {
  it('reads the outcome from the key', () => {
    assert.equal(lineEnd('flop', 'XbF'), 'folded');
    assert.equal(lineEnd('turn', 'xBf'), 'won');
    // multiway: everyone else folded; a player already all in has no decision left either
    assert.equal(lineEnd('turn', 'mBf'), 'won');
    assert.equal(lineEnd('river', 'mxBf'), 'won');
    assert.equal(lineEnd('turn', 'A'), 'allin');
    assert.equal(lineEnd('river', 'XbC'), 'showdown');
    assert.equal(lineEnd('river', 'Xx'), 'showdown');
    assert.equal(lineEnd('river', 'bF'), 'folded');
  });
  it('says nothing while the hand goes on', () => {
    assert.equal(lineEnd('flop', 'XbC'), null);
    assert.equal(lineEnd('preflop', 'R'), null);
    assert.equal(lineEnd('preflop', 'none'), null);
    assert.equal(lineEnd('river', 'more'), null);
    assert.equal(lineEnd('river', 'other'), null);
    assert.equal(lineEnd('river', 'XbR*'), null);
    assert.equal(lineEnd('river', '?'), null);
  });
  it('words the badge', () => {
    assert.deepEqual((['folded', 'won', 'allin', 'showdown'] as const).map(lineEndWords), ['folded', 'won', 'all in', 'showdown']);
    installLocale('ru', ru);
    for (const end of ['folded', 'won', 'allin', 'showdown'] as const) assert.match(lineEndWords(end), /[а-яё]/i, end);
  });
});

describe('rateWords', () => {
  it('a rare action never rounds to 0% or 100%', () => {
    assert.equal(rateWords(rate({ of: '', pct: 0.23 }), 'B').own, 'you: <1% of all hands here');
    assert.equal(rateWords(rate({ of: '', pct: 99.77 }), 'X').own, 'you: >99% of all hands here');
    assert.equal(rateWords(rate({ of: '', pct: 0 }), 'B').own, 'you: 0% of all hands here');
    assert.equal(rateWords(rate({ of: '', pct: 100 }), 'X').own, 'you: 100% of all hands here');
  });
  it('a group over nothing before you: of all hands here', () => {
    const words = rateWords(rate({ of: '', pct: 30, field: field(28) }), 'B');
    assert.equal(words.own, 'you: 30% of all hands here');
    assert.equal(words.text, 'you: 30% of all hands here · field 28%');
  });
  it('a group after their action names it in words', () => {
    assert.equal(rateWords(rate({ of: 'x', pct: 48, field: field(55) }), 'xB').text, 'you: 48% after their check · field 55%');
    assert.equal(rateWords(rate({ of: 'b', pct: 20 }), 'bF').own, 'you: 20% after their bet');
    assert.equal(rateWords(rate({ of: 'mx', pct: 20 }), 'mxB').own, 'you: 20% after their check');
  });
  it('your action after a line names the line in letters', () => {
    const words = rateWords(rate({ of: 'Xb', pct: 52, field: field(41) }), 'XbF');
    assert.equal(words.text, 'you: 52% after X·b · field 41%');
    assert.equal(rateWords(rate({ of: 'mXb', pct: 52 }), 'mXbC').own, 'you: 52% after X·b');
  });
  it('their answer names the answer and your last action', () => {
    assert.equal(rateWords(rate({ of: 'xB', who: 'they', pct: 40, field: field(33) }), 'xBf').text, 'they folded to 40% of your bets · field 33%');
    assert.equal(rateWords(rate({ of: 'XbR', who: 'they', pct: 25 }), 'XbRc').own, 'they called 25% of your raises');
    assert.equal(rateWords(rate({ of: 'B', who: 'they', pct: 9 }), 'Bb').own, 'they answered 9% of your bets');
    assert.equal(rateWords(rate({ of: 'B', who: 'they', pct: 12 }), 'Br').own, 'they raised 12% of your bets');
    assert.equal(rateWords(rate({ of: 'X', who: 'they', pct: 60 }), 'Xx').own, 'they checked behind 60% of your checks');
  });
  it('shows -- for a missing number and no field part without a field', () => {
    const words = rateWords(rate({ of: 'Xb', pct: null }), 'XbC');
    assert.equal(words.own, 'you: -- after X·b');
    assert.equal(words.field, null);
    assert.equal(rateWords(rate({ of: '', field: field(null) }), 'R').field, 'field --');
  });
  it('rounds to whole percent', () => {
    assert.equal(rateWords(rate({ of: '', pct: 47.6 }), 'R').own, 'you: 48% of all hands here');
  });
  it('words both subjects and the empty prefix in Russian, letters kept Latin', () => {
    installLocale('ru', ru);
    assert.equal(rateWords(rate({ of: '', pct: 30, field: field(28) }), 'B').text, 'вы: 30% от всех раздач здесь · поле 28%');
    assert.equal(rateWords(rate({ of: 'Xb', pct: 52 }), 'XbF').own, 'вы: 52% после X·b');
    assert.equal(rateWords(rate({ of: 'x', pct: 48 }), 'xB').own, 'вы: 48% после их чека');
    assert.equal(rateWords(rate({ of: 'xB', who: 'they', pct: 40 }), 'xBf').own, 'они сфолдили на 40% ваших ставок');
  });
});

describe('dims and continuing', () => {
  it('maps every line level to its street', () => {
    assert.equal(STREET_OF_DIM.preflop_first, 'preflop');
    assert.equal(STREET_OF_DIM.turn_line, 'turn');
    assert.ok(isLineDim('river_line'));
    assert.ok(isLineDim('flop_first'));
    assert.ok(!isLineDim('pot'));
    assert.ok(!isLineDim('toString'));
    assert.ok(isGroupDim('flop_first'));
    assert.ok(!isGroupDim('flop_line'));
    assert.equal(nextStreet('turn'), 'river');
    assert.equal(nextStreet('river'), null);
  });
  it('a line goes on unless it ended', () => {
    assert.ok(lineContinues('flop', 'XbC'));
    assert.ok(lineContinues('preflop', 'R'));
    assert.ok(lineContinues('turn', 'mxBc'));
    assert.ok(!lineContinues('flop', 'XbF'));
    assert.ok(!lineContinues('flop', 'xBf'));
    assert.ok(!lineContinues('flop', 'mbRf'), 'multiway: everyone else folded; nobody has a decision left');
    assert.ok(!lineContinues('flop', 'mXbF'));
    assert.ok(!lineContinues('river', 'mBf'));
    assert.ok(!lineContinues('river', 'XbC'));
    for (const key of ['A', 'none', 'more', 'other', 'XbR*', '?']) assert.ok(!lineContinues('flop', key), key);
  });
});
