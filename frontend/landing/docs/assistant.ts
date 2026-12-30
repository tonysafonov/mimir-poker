/** Enhance the static guide only. No client installation, queries or clipboard reads. */
export function initAssistant() {
  const setup = document.querySelector<HTMLElement>('[data-client-picker]');
  if (setup) {
    const clients = setup.querySelectorAll<HTMLButtonElement>('button[data-client]');
    const names = document.querySelectorAll<HTMLElement>('[data-client-name]');
    const choose = (selected: HTMLButtonElement) => {
      for (const button of clients) button.setAttribute('aria-pressed', String(button === selected));
      for (const name of names) name.textContent = selected.dataset.client!;
    };
    for (const button of clients) button.onclick = () => choose(button);
    choose(clients[0]);
    setup.hidden = false;
  }

  const ru = document.documentElement.lang === 'ru';
  for (const box of document.querySelectorAll<HTMLElement>('[data-prompt]')) {
    const button = box.querySelector<HTMLButtonElement>('[data-copy-prompt]')!;
    const message = box.querySelector<HTMLElement>('[role="status"]')!;
    const text = box.querySelector<HTMLElement>('[data-prompt-text]')!;
    let timer: number;
    button.hidden = false;
    button.onclick = async () => {
      window.clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(text.textContent.trim());
        message.textContent = ru ? 'Скопировано' : 'Copied';
      } catch {
        // A blocked or unavailable Clipboard API still leaves a selectable prompt.
        const range = document.createRange();
        range.selectNodeContents(text);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        message.textContent = ru ? 'Скопируйте выделенный текст вручную.' : 'Copy the selected text manually.';
      }
      timer = window.setTimeout(() => { message.textContent = ''; }, 4000);
    };
  }
}
