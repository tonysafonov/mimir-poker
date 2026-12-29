import { createSearch } from './search';
import { LANG } from '../i18n';

// textContent also works on hidden articles, but joins neighbouring paragraphs.
function plainText(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const block of copy.querySelectorAll('p, li, th, td, h3, h4, div, summary, pre, aside, blockquote')) {
    block.append(block.matches('h3, h4, summary') ? '. ' : ' ');
  }
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

export function initSearch(sections: HTMLElement[], closeMenu: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#search')!;
  const input = dialog.querySelector('input')!;
  const empty = dialog.querySelector<HTMLElement>('[role=status]')!;
  const hits = dialog.querySelector<HTMLElement>('#hits')!;
  const find = document.querySelector<HTMLButtonElement>('.find')!;
  if (/Mac|iPad|iPhone/.test(navigator.platform)) find.querySelector('kbd')!.textContent = '⌘ K';

  const search = createSearch(sections.flatMap(section => {
    const title = section.querySelector('h2')!.textContent;
    const text = plainText(section.querySelector<HTMLElement>('.body')!);
    const stats = Array.from(section.querySelectorAll<HTMLElement>('h3[id^="stat-"]'), heading => ({
      id: heading.id, title: heading.textContent, text: plainText(heading.parentElement!), parentId: section.id,
    }));
    return [{ id: section.id, title, text }, ...stats];
  }), LANG);

  let active = 0;
  function select(index: number) {
    const options = hits.children;
    if (!options.length) return;
    options[active].setAttribute('aria-selected', 'false');
    active = (index + options.length) % options.length;
    const item = options[active];
    item.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', item.id);
    item.scrollIntoView({ block: 'nearest' });
  }

  function update() {
    const results = search(input.value.trim());
    active = 0;
    input.removeAttribute('aria-activedescendant');
    empty.hidden = results.length !== 0;
    hits.replaceChildren(...results.map(({ id, title, snippet }) => {
      const link = document.createElement('a');
      link.id = 'result-' + id;
      link.href = '#' + id;
      link.tabIndex = -1;
      link.setAttribute('role', 'option');
      link.setAttribute('aria-selected', 'false');
      link.textContent = title;
      if (snippet) {
        const context = document.createElement('small');
        context.textContent = snippet;
        link.append(context);
      }
      return link;
    }));
    hits.scrollTop = 0;
    select(0);
  }

  find.onclick = () => {
    closeMenu();
    dialog.showModal();
    input.value = '';
    input.focus();
    update();
  };
  dialog.querySelector('button')!.onclick = () => dialog.close();
  dialog.onclick = event => {
    if (event.target === dialog || (event.target instanceof Element && event.target.closest('a[href]'))) dialog.close();
  };
  dialog.onclose = () => { input.value = ''; };
  input.oninput = update;
  input.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      select(active + (event.key === 'ArrowUp' ? -1 : 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      (hits.children[active] as HTMLAnchorElement | undefined)?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  };
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.isComposing || dialog.open) return;
    const shortcut = (event.metaKey || event.ctrlKey) && (event.code === 'KeyK' || event.key.toLowerCase() === 'k');
    const editable = event.target instanceof Element && event.target.closest('input:not([type=range]), textarea, [contenteditable]');
    if (!shortcut && (event.key !== '/' || event.metaKey || event.ctrlKey || editable)) return;
    event.preventDefault();
    find.click();
  });
}
