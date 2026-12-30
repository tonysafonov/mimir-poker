// The demo backend must patch fetch before any app module runs
import './api';
import { liveDemo } from './mode';
import '../index.css';
import { installLocale } from '@/lib/i18n';

/**
 * `demo.html?screen=/explore/stats` opens that screen (each landing showcase is one demo frame);
 * `&lang=ru` runs the app in Russian (the /ru landing). The language is installed before the app
 * modules load (they read their texts at load) and never stored: the demo shares the landing's
 * origin and must not change a visitor's language anywhere else.
 */
const params = new URLSearchParams(window.location.search);

async function boot() {
  if (liveDemo) document.documentElement.setAttribute('data-live-demo', '');
  if (params.get('lang') === 'ru') {
    const { default: entries } = await import('@/lib/i18n/ru');
    installLocale('ru', entries);
    document.documentElement.lang = 'ru';
  }
  // App modules load only now, after the language.
  await import('./app');
}

void boot();
