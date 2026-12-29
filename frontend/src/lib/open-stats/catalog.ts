import { GENERAL_CELLS } from '../h2n-layout';
import { cellDefinitionLines } from '../statistics/definitions';
import russian from '../i18n/ru/stats-reading';
import registry from './registry.json';
import { naming } from './labels';
import { actionRatio } from './actions';
import { actionExamples } from './examples';
import { calculation } from './expressions';
import { fieldStats } from './field';
import { continuationStats } from './continuations';
import { detailStats } from './details';
import { references } from './reference';
import type { OpenStat } from './types';
export type { OpenStat } from './types';

type Locale = 'ru' | 'en';

function ruleCode(row: string) {
  if (row === 'P24') return 'squeeze';
  if (row === 'P23') return 'limp';
  if (/^P2[56]/.test(row)) return 'steal';
  if (/^C1[234]/.test(row)) return 'donk';
  if (row.startsWith('N')) return 'missed';
  if (/^[CM]/.test(row)) return 'continuation';
  return 'definitions';
}

function general(id: keyof typeof registry.cells, ru: boolean): OpenStat {
  const record = registry.cells[id];
  const { rules } = record;
  const namingFields = naming(id, ru);
  const meta = GENERAL_CELLS[id];
  const lines = cellDefinitionLines(meta.sameAs ?? id).map(line => {
    const translated = ru ? russian[line] : null;
    return typeof translated === 'string' ? translated : line;
  });
  const [description, ...notes] = lines;
  if (meta.sameAs) notes.unshift((ru ? 'Повторяет ячейку ' : 'Repeats the cell ') + naming(meta.sameAs, ru).title + '.');
  if (id === 'postflop.cbet.Flop') notes.push(ru
    ? 'Донк до вашего решения убирает возможность. В отчётах RC01 учитывает ещё и банки с ререйзом.'
    : 'A lead before you act removes the opportunity. Reports RC01 also includes reraised pots.');
  if (/^postflop\.(fold_to_)?cbet\.(Turn|River)$/.test(id)) notes.push(ru
    ? 'На каждой предыдущей улице постфлопа ставку должны были заколлировать без рейзов.'
    : 'Each previous postflop bet must have been called without a raise.');
  const details = 'examples' in record ? {
    ...frequency(rules[0], ru), examples: actionExamples(record.examples, ru, rules[0]),
  } : calculation(meta.stat, ru);
  return {
    ...namingFields, id, auditId: id, version: registry.version, rules, kind: record.kind as OpenStat['kind'],
    description, notes, ...details, aliases: [...namingFields.aliases, meta.name, ...rules],
    code: 'examples' in record ? 'backend/app/h2n/' + ruleCode(rules[0]) + '.py' : record.kind === 'summary' ? 'backend/app/api/general.py' : 'backend/app/general_cells.py',
    test: 'examples' in record ? 'backend/tests/test_open_stats_catalog.py' : 'backend/tests/test_general_api.py',
    related: [], prompt: '',
  };
}

function frequency(rule: string, ru: boolean) {
  const [numerator, denominator] = actionRatio(rule, ru);
  return {
    numerator, denominator, formula: ru ? 'Частота (%) = 100 × действия / возможности' : 'Rate (%) = 100 × cases / opportunities',
    sample: ru ? 'Число возможностей в выбранной группе. Прочерк означает, что их нет. Ноль означает, что они были, но действие не выбрано.'
      : 'Eligible decisions in this group. A dash means no chances. Zero means there were chances but no hits.',
  };
}

function promptFor(title: string, formula: string, definition: string, ru: boolean) {
  return ru
    ? 'Через Mimir MCP проверь «' + title + '». ' + definition + ' Формула — ' + formula + '. Сверь со мной игрока, формат, даты, лимит, фильтры, улицу и точку отсчёта. Вызови connect и describe. Проверь доступность признаков до query. Покажи SQL, исходные счётчики и пропуски. Если точная выборка недоступна, объясни расхождение и не выдавай оценку за число Mimir.'
    : 'Check “' + title + '” via Mimir MCP. ' + definition + ' Formula — ' + formula + '. Confirm player, format, dates, stakes, filters, street and starting decision. Use connect and describe. Verify the inputs are available before query. Show SQL, raw counts and missing data. Explain any gap if you cannot reproduce the exact sample. Label estimates explicitly.';
}

function registryKey(id: string) {
  return Object.hasOwn(registry.quick, id);
}

const cache = new Map<Locale, OpenStat[]>();

export function openStats(lang: Locale): OpenStat[] {
  const cached = cache.get(lang);
  if (cached) return cached;
  const ru = lang === 'ru';
  const ids = Object.keys(registry.cells) as (keyof typeof registry.cells)[];
  const stats = ids.map(id => general(id, ru));
  stats.push(...references(ru, stats), ...continuationStats(ru), ...fieldStats(ru), ...detailStats(ru));
  const paired: Record<string, string> = {
    'postflop.cbet.Flop': 'reports.cbet_flop',
    'postflop.cbet.Turn': 'reports.barrel2_turn',
    'postflop.cbet.River': 'reports.barrel3',
    'postflop.missed_cbet.Flop': 'reports.missed_cbet',
    'postflop.vs_cbet_raised.Call': 'reports.call_cbet',
    'postflop.vs_cbet_raised.Raise': 'reports.raise_cbet',
    'preflop.open_raise.Total': 'reports.raise_first_in',
    'summary.bb100.Total': 'money.interval',
    'reports.rakeback': 'money.rakeback_rate',
    'reports.ev_diff': 'money.all_in_ev',
    'postflop.fold_to_cbet.Flop': 'postflop.vs_cbet_raised.Fold',
    'reports.roi': 'reports.net_won',
    'preflop.three_bet.Total': 'preflop.squeeze.Total',
  };
  const reverse = new Map(Object.entries(paired).map(([a, b]) => [b, a]));
  const order = new Map(stats.map((s, i) => [s, i]));
  for (const stat of stats) {
    const pair = paired[stat.id] ?? reverse.get(stat.id);
    if (pair && (registryKey(stat.id) || registryKey(pair))) stat.compareId = pair;
    const candidates = stats.filter(s => s.section === stat.section && s.rowId !== stat.rowId);
    const nearby = candidates.filter(s => s.column === stat.column);
    // Prefer neighbours within the same group over unrelated early rows.
    const distance = (other: OpenStat) => Math.abs(order.get(other)! - order.get(stat)!);
    nearby.sort((a, b) => distance(a) - distance(b));
    const related = new Map<string, string>();
    for (const s of [...nearby, ...candidates]) {
      if (!related.has(s.rowId)) related.set(s.rowId, s.id);
    }
    stat.related = [...new Set([...(pair ? [pair] : []), ...stat.related, ...related.values()])].slice(0, 4);
    if (!stat.prompt) {
      const context = [stat.description, ...new Set([stat.numerator, stat.denominator, stat.sample].filter(Boolean)), ...stat.notes];
      stat.prompt = promptFor(stat.title, stat.formula, context.map(line => /[.!?]$/.test(line) ? line : line + '.').join(' '), ru);
    }
  }
  cache.set(lang, stats);
  return stats;
}

export function openStat(id: string, lang: Locale): OpenStat {
  const stat = openStats(lang).find(item => item.id === id);
  if (!stat) throw new Error('Unknown Open Stats id ' + id);
  return stat;
}
