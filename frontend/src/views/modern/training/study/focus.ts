/** Move keyboard focus and the nearest scrolling pane together on study transitions. */
export function reveal(node: HTMLElement | null) {
  if (!node) return;
  node.focus({ preventScroll: true });
  node.scrollIntoView({ block: 'start' });
}
