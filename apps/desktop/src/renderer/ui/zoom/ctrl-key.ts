// Whether the Ctrl key is really down (PLAN.md P13.4). A touchpad pinch reaches the page as
// `wheel` events with `ctrlKey` set though the key is up, so the key's own state tells a pinch
// from Ctrl+scroll. Read from keys and mouse events, which carry the real state; leaving the
// window lets it go.

let held = false;
let watching = false;

function read(event: KeyboardEvent | MouseEvent): void {
  held = event.ctrlKey;
}

/** Starts watching (once, at start-up, before the first wheel event that needs it). */
export function watchCtrlKey(): void {
  if (watching) return;
  watching = true;
  for (const type of ['keydown', 'keyup', 'mousemove', 'mousedown', 'mouseup'] as const) {
    window.addEventListener(type, read, { capture: true, passive: true });
  }
  window.addEventListener('blur', () => {
    held = false;
  });
}

export function ctrlHeld(): boolean {
  return held;
}
