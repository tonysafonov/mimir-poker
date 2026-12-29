// The table of contents and all articles are present in the original HTML.
// Search indexes only that text and never puts a query in a URL or storage.
const contents = document.querySelector<HTMLElement>('#contents')!;
const button = contents.querySelector('button')!;
const input = contents.querySelector('input')!;
const empty = contents.querySelector<HTMLElement>('[role="status"]')!;
const links = contents.querySelector<HTMLElement>('.links')!;
const languages = document.querySelectorAll<HTMLAnchorElement>('header a[hreflang]');
const normalize = (text: string) => text.toLowerCase().replaceAll('ё', 'е').replace(/[-–‑]/g, '');
const items = Array.from(links.querySelectorAll('a'), link => {
  const section = document.getElementById(link.hash.slice(1))!;
  return { link, section, text: normalize(section.textContent) };
});

function search() {
  const words = normalize(input.value).trim().split(/\s+/);
  for (const { link, text } of items) link.hidden = !words.every(word => text.includes(word));
  for (const group of links.querySelectorAll('div')) group.hidden = !group.querySelector('a:not([hidden])');
  empty.hidden = items.some(({ link }) => !link.hidden);
  links.scrollTop = 0;
}

function menu(open: boolean) {
  button.setAttribute('aria-expanded', String(open));
}

button.onclick = () => menu(button.getAttribute('aria-expanded') !== 'true');
input.oninput = search;
input.onkeydown = event => {
  if (event.key === 'Enter') links.querySelector<HTMLAnchorElement>('a:not([hidden])')?.click();
};
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === '/' && event.target !== input) {
    event.preventDefault();
    menu(true);
    input.focus();
    input.select();
  } else if (event.key === 'Escape' && (contents.contains(document.activeElement) || button.getAttribute('aria-expanded') === 'true')) {
    if (input.value) {
      input.value = '';
      search();
    } else {
      menu(false);
      if (button.offsetWidth) button.focus();
      else input.blur();
    }
  }
});
document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return;
  if (!contents.contains(event.target) || event.target.closest('a')) menu(false);
  if (event.target.closest('a[href^="#"]') && input.value) {
    input.value = '';
    search();
  }
});

const fromBottom = [...items].reverse();
let current: HTMLAnchorElement | undefined;
function updateLocation() {
  const edge = contents.getBoundingClientRect().top + button.offsetHeight + 36;
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
  // While a linked heading is visible, preserve that link even if a font finishes
  // loading after navigation and moves the article a few lines down.
  const target = items.find(({ link }) => link.hash === location.hash);
  const heading = target?.section.querySelector('h2')?.getBoundingClientRect();
  const active = heading && heading.bottom > edge - 36 && heading.top < window.innerHeight
    ? target?.link
    : atEnd ? fromBottom[0].link : fromBottom.find(({ section }) => section.getBoundingClientRect().top <= edge)?.link;
  if (active === current) return;
  current?.removeAttribute('aria-current');
  current = active;
  for (const link of languages) link.hash = active?.hash ?? '';
  if (!active) return;
  active.setAttribute('aria-current', 'location');
  if (!input.value && !button.offsetWidth && !contents.matches(':hover, :focus-within')) {
    const top = active.offsetTop - links.scrollTop;
    if (top < 0 || top + active.offsetHeight > links.clientHeight) links.scrollTop += top - links.clientHeight / 2;
  }
}

input.closest('label')!.hidden = false;
document.documentElement.classList.add('enhanced');
window.addEventListener('scroll', updateLocation, { passive: true });
window.addEventListener('resize', updateLocation);
window.addEventListener('hashchange', updateLocation);
window.addEventListener('load', updateLocation);
updateLocation();
