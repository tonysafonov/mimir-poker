import { tr } from '../i18n';
import { initAssistant } from './assistant';
import { initSearch } from './search-dialog';

const root = document.documentElement;
const home = document.getElementById('home')!;
const sections = Array.from(document.querySelectorAll<HTMLElement>('#guide > section'));
const contents = document.getElementById('contents')!;
const links = Array.from(contents.querySelectorAll('a'));
const language = document.querySelector<HTMLAnchorElement>('header a[hreflang]')!;
const menu = document.getElementById('menu')!;
const toc = document.getElementById('toc')!;
const pageTitle = document.title;

function initTheme() {
  const theme = document.getElementById('theme')!;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const key = 'mimir-docs-theme';
  let preference: string | null = null;
  try { preference = localStorage.getItem(key); } catch { /* Storage is optional. */ }
  function apply() {
    const dark = preference ? preference === 'dark' : system.matches;
    root.classList.toggle('dark', dark);
    theme.setAttribute('aria-pressed', String(dark));
  }
  theme.onclick = () => {
    preference = root.classList.contains('dark') ? 'light' : 'dark';
    apply();
    try { localStorage.setItem(key, preference); } catch { /* Keep it for this page. */ }
  };
  system.addEventListener('change', apply);
  apply();
}

function initExamples() {
  const sliders = document.querySelectorAll<HTMLInputElement>('.lab input');
  function update(share: number) {
    // Of 200 chances, 2 × share face BTN. Folding frequencies stay at 60% and 40%.
    const folds = Math.round(2 * share * .6 + (200 - 2 * share) * .4);
    for (const slider of sliders) {
      slider.value = String(share);
      slider.setAttribute('aria-valuetext', share + '% BTN, ' + (100 - share) + '% SB');
      const panel = slider.parentElement!;
      panel.querySelector('strong')!.textContent = folds / 2 + '%';
      panel.querySelector('.fig span')!.textContent = 'BTN ' + share + '%';
      panel.querySelector('.fig span:last-child')!.textContent = 'SB ' + (100 - share) + '%';
      panel.querySelector('small')!.textContent = folds + tr(' folds in 200 decisions', ' фолдов из 200 решений');
    }
  }
  for (const slider of sliders) slider.oninput = () => update(slider.valueAsNumber);
  update(sliders[0].valueAsNumber);
}

function showMenu(open: boolean) {
  menu.setAttribute('aria-expanded', String(open));
  contents.classList.toggle('open', open);
  if (open) contents.querySelector<HTMLAnchorElement>('[aria-current]')?.focus();
}

menu.onclick = () => showMenu(!contents.classList.contains('open'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && contents.classList.contains('open')) {
    showMenu(false);
    menu.focus();
  }
});
document.addEventListener('focusin', event => {
  if (event.target instanceof Node && !contents.contains(event.target) && !menu.contains(event.target)) showMenu(false);
});

function outline(section: HTMLElement) {
  const headings = Array.from(section.querySelectorAll<HTMLElement>('.body h3'))
    .filter(heading => !heading.closest('details, [data-no-toc], [hidden]'));
  toc.hidden = headings.length < 2;
  toc.querySelector('div')!.replaceChildren(...headings.map(heading => {
    const anchor = document.createElement('a');
    anchor.href = '#' + heading.id;
    anchor.textContent = heading.textContent;
    if (anchor.hash === location.hash) anchor.setAttribute('aria-current', 'location');
    return anchor;
  }));
  section.append(toc);
}

function navigate(focus: boolean) {
  const target = document.getElementById(location.hash.slice(1));
  const article = target?.closest<HTMLElement>('#guide > section');
  const page = article ?? home;
  for (const item of [home, ...sections]) item.hidden = item !== page;
  if (article) outline(article);
  const heading = article && target?.matches('h3') ? target : null;
  const title = heading ?? article?.querySelector('h2');
  document.title = title ? title.textContent + ' · Mimir Poker' : pageTitle;
  language.hash = heading?.id ?? article?.id ?? '';

  for (const link of links) {
    if (link.hash !== '#' + page.id) {
      link.removeAttribute('aria-current');
      continue;
    }
    link.setAttribute('aria-current', 'location');
    const group = link.closest('details');
    if (group) group.open = true;
    const top = link.offsetTop - contents.scrollTop;
    if (top < 0 || top + link.offsetHeight > contents.clientHeight) contents.scrollTop += top - contents.clientHeight / 2;
  }
  if (focus) (heading ?? page).focus({ preventScroll: true });
  if (heading) heading.scrollIntoView();
  else window.scrollTo(0, 0);
}

document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  const anchor = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
  if (anchor || !event.target.closest('#menu, #contents')) showMenu(false);
  if (!anchor || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (anchor.hash === '#guide') {
    event.preventDefault();
    document.getElementById('guide')!.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else if (anchor.hash === location.hash) {
    // Reopening the current article from search or the drawer has no hashchange.
    event.preventDefault();
    navigate(true);
  }
});

initTheme();
initExamples();
initSearch(sections, () => showMenu(false));
initAssistant();
contents.querySelector('details')!.open = false;
for (const section of sections) {
  section.querySelector('h2')!.setAttribute('aria-level', '1');
  section.querySelectorAll<HTMLElement>('.body h3').forEach((heading, index) => {
    heading.id ||= section.id + '-' + (index + 1);
    heading.tabIndex = -1;
    heading.setAttribute('aria-level', '2');
  });
}
root.classList.add('enhanced');
window.addEventListener('hashchange', () => navigate(true));
navigate(false);
