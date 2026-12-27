import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { currentLocale, installLocale, intlLocale, pickLocale, pluralWord, st, t, tc } from '../src/lib/i18n';
import { dictionaryProblems } from '../scripts/check-i18n';
import ru from '../src/lib/i18n/ru';

afterEach(() => installLocale('en', {}));

describe('language choice', () => {
  it('prefers the stored choice, then the system language, then English', () => {
    assert.equal(pickLocale('en', 'ru-RU'), 'en');
    assert.equal(pickLocale('ru', 'en-US'), 'ru');
    assert.equal(pickLocale(null, 'ru-RU'), 'ru');
    assert.equal(pickLocale(null, 'de-DE'), 'en');
    assert.equal(pickLocale('xx', undefined), 'en');
  });
  it('stays English until a language is installed', () => {
    assert.equal(currentLocale(), 'en');
    assert.equal(intlLocale(), 'en-US');
    assert.equal(t('Hands'), 'Hands');
  });
});

describe('t', () => {
  it('fills placeholders with or without an entry', () => {
    assert.equal(t('Showing {n} hands', { n: 5 }), 'Showing 5 hands');
    installLocale('ru', { 'Showing {n} hands': 'Показано раздач: {n}' });
    assert.equal(t('Showing {n} hands', { n: 5 }), 'Показано раздач: 5');
  });
  it('falls back to the English text', () => {
    installLocale('ru', {});
    assert.equal(t('No such entry'), 'No such entry');
  });
  it('tc reads the context entry, then the plain one', () => {
    installLocale('ru', { 'verb|Open': 'Открыть', Open: 'Открытый' });
    assert.equal(tc('verb', 'Open'), 'Открыть');
    assert.equal(tc('other', 'Open'), 'Открытый');
  });
});

describe('st', () => {
  it('translates a whole label, else its parts, and keeps stat names', () => {
    installLocale('ru', { Unopened: 'Без рейза', 'Small Blind': 'Малый блайнд', 'vs Cutoff': 'против катоффа' });
    assert.equal(st('Unopened'), 'Без рейза');
    assert.equal(st('Open Raise · Small Blind · vs Cutoff'), 'Open Raise · Малый блайнд · против катоффа');
  });
  it('does nothing in English', () => {
    assert.equal(st('Open Raise · Small Blind'), 'Open Raise · Small Blind');
  });
});

describe('plural', () => {
  it('picks the Russian form by number', () => {
    installLocale('ru', { '#hand': ['раздача', 'раздачи', 'раздач'] });
    const word = (n: number) => pluralWord(n, 'hand', 'hands');
    assert.deepEqual([1, 2, 5, 11, 21, 22, 25, 101].map(word), ['раздача', 'раздачи', 'раздач', 'раздач', 'раздача', 'раздачи', 'раздач', 'раздача']);
  });
  it('keeps English forms', () => {
    assert.equal(pluralWord(1, 'hand', 'hands'), 'hand');
    assert.equal(pluralWord(2, 'hand', 'hands'), 'hands');
  });
});

describe('Russian dictionary', () => {
  it('has matching placeholders and complete plural forms', () => {
    assert.deepEqual(dictionaryProblems(), []);
  });
  it('is a plain object of entries', () => {
    assert.equal(typeof ru, 'object');
  });
});
