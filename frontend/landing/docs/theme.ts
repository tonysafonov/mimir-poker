export function initTheme() {
  const root = document.documentElement;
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
