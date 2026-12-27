import { RELEASES_URL } from '../src/lib/electron';

const SITE = 'https://mimirpoker.com';
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const EVENTS = [
  'demo_open', 'demo_first_action', 'demo_stats', 'demo_spots', 'demo_replayer',
  'click_github', 'click_telegram', 'click_download',
] as const;
type EventName = typeof EVENTS[number];
type Count = (name: EventName) => void;

function parseUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function umamiEndpoint(origin?: string) {
  if (!origin) return;
  const host = parseUrl(origin);
  if (!host || host.protocol !== 'https:' || host.origin === SITE ||
      (origin !== host.origin && origin !== host.origin + '/')) return;
  return host.origin + '/api/send';
}

// Never copy a referrer, campaign value or link into an event.
function source(referrer: string) {
  if (!referrer) return 'direct';
  const host = parseUrl(referrer)?.hostname;
  if (host === 'github.com') return 'github';
  if (host === 't.me' || host === 'web.telegram.org') return 'telegram';
  if (host === 'mimirpoker.com') return 'internal';
  if (host === 'www.google.com' || host === 'yandex.ru' || host === 'www.bing.com') return 'search';
  return 'other';
}

export function outbound(href: string) {
  const link = parseUrl(href);
  if (link?.origin === 'https://t.me') return 'click_telegram';
  if (link?.origin !== 'https://github.com') return;
  if (href.startsWith(`${RELEASES_URL}/`) &&
      /\/(?:latest\/download|download\/[^/]+)\/Mimir-Poker(?:-Setup\.exe|\.AppImage|-(?:arm64|x64)\.(?:dmg|zip))$/.test(link.pathname)) {
    return 'click_download';
  }
  return 'click_github';
}

/** One counter per top-level document, including all remounts of its lazy tour frame. */
export function counter(page: URL, referrer: string, lang: string, origin: string, website: string, send: typeof fetch) {
  const endpoint = umamiEndpoint(origin);
  if (!endpoint || !UUID.test(website)) return;
  if (page.origin !== SITE || !['/', '/index.html', '/ru', '/ru/', '/ru.html', '/demo.html'].includes(page.pathname)) return;
  const demo = page.pathname === '/demo.html';
  const language = lang === 'ru' ? 'ru' : 'en';
  const url = demo ? '/demo.html' : language === 'ru' ? '/ru' : '/';
  const payload = { website, hostname: 'mimirpoker.com', url, language, tag: source(referrer) };
  const post = (name?: EventName) => {
    void send(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', keepalive: true,
      body: JSON.stringify({ type: 'event', payload: { ...payload, name } }),
    }).catch(() => {}); // Blocking analytics must never break navigation or the demo.
  };
  post();
  const seen = new Set<EventName>();
  const count: Count = name => {
    if (!EVENTS.includes(name)) return;
    if (name.startsWith('demo_')) {
      if (seen.has(name)) return;
      seen.add(name);
      if (name !== 'demo_open') count('demo_open');
    }
    post(name);
  };
  if (demo) count('demo_open');
  return count;
}

function screen(path: string, count: Count) {
  if (path === '/explore/stats') count('demo_stats');
  if (path === '/explore/spots') count('demo_spots');
}

/** Direct demo opens count immediately. A lazy frame stays silent until a real action. */
export function demoActions(count: Count, embedded: boolean) {
  let active = false;
  let current = '';
  return {
    route(path: string) {
      current = path;
      if (active || !embedded) screen(path, count);
    },
    activate(event: MouseEvent | KeyboardEvent) {
      if (active || !event.isTrusted) return false;
      if (event.type !== 'click' && !(event.type === 'keydown' && 'key' in event && ['Enter', ' '].includes(event.key))) return false;
      active = true;
      count('demo_first_action');
      screen(current, count);
      return true;
    },
  };
}

const MESSAGE = 'mimir-demo:metric';

/** Called once by each website entry, outside React and after the demo installs its language. */
export function startAnalytics() {
  const origin = import.meta.env.VITE_UMAMI_ORIGIN;
  const website = import.meta.env.VITE_UMAMI_WEBSITE_ID;
  if (!import.meta.env.PROD || !origin || !website || location.origin !== SITE ||
      navigator.doNotTrack === '1' || ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl)) return;
  const embedded = window !== window.top;
  const demo = location.pathname === '/demo.html';
  if (embedded && (!demo || !window.frameElement?.closest('#tour-panel'))) return;

  const count: Count | undefined = embedded
    ? name => window.parent.postMessage({ type: MESSAGE, name }, SITE)
    : counter(new URL(location.href), document.referrer, document.documentElement.lang, origin, website, window.fetch.bind(window));
  if (!count) return;

  document.addEventListener('click', event => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const link = event.target.closest('a');
    const name = link && outbound(link.href);
    if (name) count(name);
    const control = event.target.closest<HTMLElement>('[data-demo-screen]');
    if (!demo && control && document.querySelector('#tour-panel iframe')) {
      count('demo_open');
      screen(control.dataset.demoScreen ?? '', count);
    }
  }, true);

  if (!demo) {
    window.addEventListener('message', event => {
      if (event.origin !== SITE || event.data?.type !== MESSAGE) return;
      const frame = document.querySelector<HTMLIFrameElement>('#tour-panel iframe');
      if (frame && event.source === frame.contentWindow) count(event.data.name);
    });
    return;
  }

  const actions = demoActions(count, embedded);
  const activate = (event: MouseEvent | KeyboardEvent) => {
    // Space on the document scrolls the frame. Only accept activation keys on controls.
    if (event.type === 'keydown' && (!(event.target instanceof Element) ||
        !event.target.closest('button, a[href], [role="button"], [role="tab"]'))) return;
    if (!actions.activate(event)) return;
    const observer = new MutationObserver(() => {
      if (!document.querySelector('[data-full-replayer]')) return;
      observer.disconnect();
      count('demo_replayer');
    });
    observer.observe(document.body, { subtree: true, childList: true });
  };
  document.addEventListener('click', activate, true);
  document.addEventListener('keydown', activate, true);
  return actions.route;
}
