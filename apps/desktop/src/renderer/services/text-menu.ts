// The right-click menu on text (PLAN.md P13.6). A right-click the page leaves alone reaches the
// main process as Chromium's context menu, with the misspelt word under the pointer and its
// suggestions (only Chromium knows them: Windows' spell checker answers in the browser process);
// the main process passes it back here, and MyNote draws its own menu. The page notes what it
// knows first (the element with the focus, a web link under the pointer), from the DOM event.
import { useSyncExternalStore } from 'react';
import type { EditCommand, TextMenuEvent } from '../../shared/bridge';
import type { TextMenuContext, TextMenuEntry } from '../ui/text-menu/text-menu-items';
import { bridge, request } from './bridge';

export interface OpenTextMenu {
  /** A new number for each right-click, so a new menu replaces an open one. */
  id: number;
  at: { x: number; y: number };
  context: TextMenuContext;
}

let open: OpenTextMenu | null = null;
let opened = 0;
/** What the page noted about the latest right-click. */
let noted: { link: string | null; focus: HTMLElement | null } = { link: null, focus: null };
/** Where the focus goes back when the menu closes. */
let focusBack: HTMLElement | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

let listening = false;

/** Takes right-clicks from the main process (once). Without the bridge nothing arrives. */
export function listenToTextMenus(): void {
  if (listening || !bridge) return;
  listening = true;
  // Capture: before any handler of the page, so a link noted by one is kept.
  window.addEventListener(
    'contextmenu',
    () => {
      const active = document.activeElement;
      noted = { link: null, focus: active instanceof HTMLElement ? active : null };
    },
    { capture: true },
  );
  bridge.onTextMenu((event: TextMenuEvent) => {
    const { x, y, ...rest } = event;
    focusBack = noted.focus;
    opened += 1;
    open = { id: opened, at: { x, y }, context: { ...rest, link: noted.link } };
    noted = { link: null, focus: null };
    emit();
  });
}

/** Whether right-clicks open MyNote's text menu (the desktop app), rather than the page's own. */
export function textMenusAvailable(): boolean {
  return bridge !== undefined;
}

/** A web link in text was right-clicked: its menu opens, with spelling items above (P12.1). */
export function noteContextLink(url: string): void {
  noted = { ...noted, link: url };
}

export function useTextMenu(): OpenTextMenu | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
  );
}

/** Closes the menu and gives the focus back to the text it was opened on. */
export function closeTextMenu(): void {
  if (!open) return;
  open = null;
  focusBack?.focus({ preventScroll: true });
  emit();
}

/** Runs one of the menu's own entries (the link menu runs its items itself). */
export function runTextMenuEntry(entry: TextMenuEntry): void {
  closeTextMenu();
  switch (entry.kind) {
    case 'suggestion':
      void request('spellcheck.replace', { word: entry.word });
      return;
    case 'add-word':
      void request('spellcheck.addWord', { word: entry.word });
      return;
    case 'edit':
      void runEdit(entry.command);
      return;
    default:
      return;
  }
}

export function runEdit(command: EditCommand): Promise<unknown> {
  return request('edit.run', { command });
}
