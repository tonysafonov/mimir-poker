import { tr } from '../i18n';
import { tally } from './tally';
import { statTokens, rankTerms } from '../../src/lib/open-stats/search';
import { initTheme } from '../docs/theme';

function catalog(input: HTMLInputElement) {
  const groups = document.querySelectorAll<HTMLButtonElement>('[data-filter]');
  const reset = document.querySelector<HTMLButtonElement>('#reset')!;
  const index = Array.from(document.querySelectorAll<HTMLElement>('[data-section]'), group => ({
    group,
    rows: Array.from(group.querySelectorAll<HTMLElement>('.stat-row'), row => ({
      row,
      label: row.querySelector('a')!,
      cells: Array.from(row.querySelectorAll<HTMLAnchorElement>('[data-terms]'), link => ({
        link, terms: link.dataset.terms!.split(' '),
      })),
    })),
  }));
  let section = '';
  function update() {
    const words = statTokens(input.value.slice(0, 240), true);
    let total = 0;
    for (const button of groups) button.setAttribute('aria-pressed', String(button.dataset.filter === section));
    for (const { group, rows } of index) {
      const start = total;
      if (!section || group.dataset.section === section) {
        // A search for "3bet BTN" should open 3-Bet, ahead of Fold to 3-Bet.
        const order = [];
        for (const { row, label, cells } of rows) {
          let rank = Infinity;
          row.hidden = true;
          for (const { link, terms } of cells) {
            const score = rankTerms(terms, words);
            link.hidden = !Number.isFinite(score);
            if (link.hidden) continue;
            rank = Math.min(rank, score);
            if (row.hidden) label.href = link.href;
            row.hidden = false;
            total++;
          }
          order.push({ row, rank });
        }
        group.append(...order.sort((a, b) => a.rank - b.rank).map(item => item.row));
      }
      group.hidden = start === total;
    }
    document.querySelector('.results b')!.textContent = String(total);
    document.getElementById('empty')!.hidden = total !== 0;
    reset.hidden = !section && !input.value;
  }

  for (const button of groups) button.onclick = () => { section = button.dataset.filter!; update(); };
  reset.onclick = () => {
    input.value = section = '';
    update();
    input.focus();
  };
  input.oninput = update;
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      document.querySelector<HTMLAnchorElement>('[data-section]:not([hidden]) [data-terms]:not([hidden])')?.click();
    }
  };
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.isComposing || event.target === input) return;
    if (event.metaKey || event.ctrlKey ? event.code !== 'KeyK' : event.key !== '/') return;
    event.preventDefault();
    input.focus();
    input.select();
  });
  update();
}

function updateTally() {
  const total = document.querySelector('.tally');
  if (!total) return;
  const effects = Array.from(document.querySelectorAll<HTMLElement>('[data-effect]:not([hidden])'), el => el.dataset.effect!);
  total.querySelector('b')!.textContent = String(effects.length);
  total.querySelector('strong')!.textContent = tally(effects);
}

function playback(example: HTMLElement) {
  const steps = [...example.querySelectorAll<HTMLElement>('li, .effect')];
  const previous = example.querySelector<HTMLButtonElement>('.previous')!;
  const advance = example.querySelector<HTMLButtonElement>('.advance')!;
  function show(index: number) {
    steps.forEach((step, i) => { step.hidden = i > index; });
    updateTally();
    previous.disabled = index === 0;
    example.querySelector('.steps b')!.textContent = String(index + 1);
    const done = index === steps.length - 1;
    advance.firstChild!.textContent = done ? tr('Replay', 'Сначала')
      : index === steps.length - 2 ? tr('Result', 'Итог') : tr('Next', 'Далее');
    advance.onclick = () => show(done ? 0 : index + 1);
    previous.onclick = () => show(index - 1);
  }
  show(0);
  return () => show(steps.length - 1);
}

initTheme();
const input = document.querySelector<HTMLInputElement>('#filter');
if (input) catalog(input);
const examples = Array.from(document.querySelectorAll<HTMLElement>('.example'), playback);
const reveal = document.getElementById('reveal');
if (reveal) reveal.onclick = () => examples.forEach(showResult => showResult());
const copy = document.getElementById('copy');
if (copy) copy.onclick = async () => {
  const prompt = document.getElementById('prompt')!;
  const status = copy.nextElementSibling!;
  try {
    await navigator.clipboard.writeText(prompt.textContent);
    status.textContent = tr('Copied', 'Скопировано');
  } catch {
    window.getSelection()?.selectAllChildren(prompt);
    status.textContent = tr('Copy the selected text manually.', 'Скопируйте выделенный текст вручную.');
  }
};
document.documentElement.classList.add('enhanced');
