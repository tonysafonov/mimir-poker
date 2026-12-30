import { unifiedSearch, type SearchIndex } from './unified-search';
import { LANG, DOCS_URL } from '../i18n';

export function initSearch(closeMenu: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#search')!;
  const input = dialog.querySelector('input')!;
  const empty = dialog.querySelector<HTMLElement>('[role=status]:not(.search-state)')!;
  const hits = dialog.querySelector<HTMLElement>('#hits')!;
  const find = document.querySelector<HTMLButtonElement>('.find')!;
  if (/Mac|iPad|iPhone/.test(navigator.platform)) find.querySelector('kbd')!.textContent = '⌘ K';

  const message = dialog.querySelector<HTMLElement>('.search-state')!;
  let search: ReturnType<typeof unifiedSearch> | undefined;
  let pending: Promise<void> | undefined;
  function load() {
    if (search || pending) return;
    message.hidden = false;
    message.textContent = LANG === 'ru' ? 'Загрузка справочника…' : 'Loading documentation…';
    pending = fetch(DOCS_URL[LANG] + '/search-index.json')
      .then(r => {
        if (!r.ok) throw new Error('Index unavailable');
        return r.json() as Promise<SearchIndex>;
      })
      .then(index => {
        search = unifiedSearch(index, LANG);
        message.hidden = true;
        update();
      })
      .catch(() => {
        message.textContent = LANG === 'ru' ? 'Не удалось загрузить поиск. Попробуйте открыть его ещё раз.' : 'Could not load search. Reopen to retry.';
      })
      .finally(() => { pending = undefined; });
  }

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
    if (!search) return;
    const results = search(input.value.trim());
    active = 0;
    input.removeAttribute('aria-activedescendant');
    empty.hidden = results.length !== 0;
    hits.replaceChildren(...results.map(({ href, group, title, snippet }, i) => {
      const link = document.createElement('a');
      link.id = 'result-' + i;
      link.href = href;
      link.tabIndex = -1;
      link.setAttribute('role', 'option');
      link.setAttribute('aria-selected', 'false');
      const category = document.createElement('span');
      category.textContent = group;
      category.className = 'hit-group';
      link.append(category, title);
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
    load();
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
      const open = () => { if (dialog.open) (hits.children[active] as HTMLAnchorElement | undefined)?.click(); };
      if (pending) void pending.then(open);
      else open();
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
