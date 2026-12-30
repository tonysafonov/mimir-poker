import { tr } from '../i18n';
import { tally } from './tally';
import '../docs/navigation';

function catalog() {
  const groups = document.querySelectorAll<HTMLButtonElement>('[data-filter]');
  const reset = document.getElementById('reset')!;
  function update(key: string) {
    let total = 0;
    for (const button of groups) button.setAttribute('aria-pressed', String(button.dataset.filter === key));
    for (const section of document.querySelectorAll<HTMLElement>('[data-section]')) {
      section.hidden = !!key && section.dataset.section !== key;
      if (!section.hidden) total += section.querySelectorAll('[data-terms]').length;
    }
    document.querySelector('.results b')!.textContent = String(total);
    reset.hidden = !key;
  }
  for (const button of groups) button.onclick = () => update(button.dataset.filter!);
  reset.onclick = () => { update(''); groups[0].focus(); };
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

if (document.querySelector('.filters')) catalog();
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
