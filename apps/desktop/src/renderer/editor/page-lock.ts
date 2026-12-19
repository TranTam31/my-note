// A locked page's editor (ARCHITECTURE.md §6.3, PLAN.md P13.10): read-only, as in Notion's Lock
// page. ProseMirror's `editable` is off (no caret, the browser types nothing), and every
// transaction that would change the document is refused, whatever started it: a key BlockNote or
// MyNote handles, a menu, a toggle's checkbox, Undo. BlockNote's own `isEditable` stays on, so
// its side menu still shows the handle (whose menu offers only Copy link to block) and text can
// still be selected, copied, translated and collected (§14.6: collecting never writes to the
// page). Store patches (outside undo history) still apply, so the page follows changes made
// elsewhere.
import { createExtension, type ExtensionOptions } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';

/** Each editor's lock, read when needed: a page is locked and unlocked while it is open. */
const locks = new WeakMap<object, () => boolean>();

/** A page's lock as its editor reads it: the editor is made once, the lock changes while open. */
export interface LockSwitch {
  get(): boolean;
  set(locked: boolean): void;
}

export function lockSwitch(initial: boolean): LockSwitch {
  let locked = initial;
  return {
    get: () => locked,
    set: (next) => {
      locked = next;
    },
  };
}

/** Whether the editor's page is locked. */
export function isPageLocked(editor: object): boolean {
  return locks.get(editor)?.() ?? false;
}

/** Whether the editor takes changes: editable (BlockNote) and its page not locked. */
export function canEdit(editor: { isEditable: boolean }): boolean {
  return !isPageLocked(editor) && editor.isEditable;
}

/**
 * Whether a transaction may apply on a locked page: anything that leaves the document as it is
 * (the selection, decorations), and store patches, which are kept out of undo history.
 */
export function passesLock(tr: { docChanged: boolean; getMeta(key: string): unknown }): boolean {
  return !tr.docChanged || tr.getMeta('addToHistory') === false;
}

/** The ProseMirror half: not editable while locked, and no change to the document gets in. */
export function pageLockPlugin(locked: () => boolean): Plugin {
  return new Plugin({
    key: new PluginKey('mynotePageLock'),
    props: { editable: () => !locked() },
    filterTransaction: (tr) => !locked() || passesLock(tr),
  });
}

/**
 * BlockNote reads `isEditable` from ProseMirror's view, and hides its side menu (the handle) on a
 * view that is not editable. On this editor it reads as editable while the page is locked: the
 * handle still shows, and the lock itself refuses the changes. `canEdit` is the real answer.
 */
function keepEditableForBlockNote(editor: object, locked: () => boolean): void {
  const property = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'isEditable');
  const get = property?.get;
  const set = property?.set;
  if (!get || !set) return;
  Object.defineProperty(editor, 'isEditable', {
    configurable: true,
    get(this: object) {
      return locked() || (get.call(this) as boolean);
    },
    set(this: object, value: boolean) {
      set.call(this, value);
    },
  });
}

export const pageLockExtension = createExtension(
  ({ editor, options }: ExtensionOptions<{ locked: () => boolean }>) => {
    locks.set(editor, options.locked);
    keepEditableForBlockNote(editor, options.locked);
    return { key: 'mynotePageLock', prosemirrorPlugins: [pageLockPlugin(options.locked)] };
  },
);

/** A database view inside the page keeps its own inputs: its records are pages of their own. */
function inDatabase(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-database-id]') !== null;
}

/**
 * Stops input that would reach the page's blocks while it is locked: typing in an input inside a
 * block (an image's caption), paste, cut, drops (files, pages from the sidebar, text) and a
 * checklist's checkbox. Listens in the capture phase on the editor's container and must be added
 * before MyNote's other listeners there, so `stopImmediatePropagation` keeps them from running.
 */
export function guardLockedPage(container: HTMLElement, locked: () => boolean): () => void {
  const abort = new AbortController();
  const listen = (type: string, handler: (event: Event) => void) =>
    container.addEventListener(
      type,
      (event) => {
        if (locked() && !inDatabase(event.target)) handler(event);
      },
      { capture: true, signal: abort.signal },
    );
  const refuse = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of ['beforeinput', 'paste', 'cut', 'drop']) listen(type, refuse);
  // Not cancelled: a dragover nobody cancels refuses the drop.
  listen('dragover', (event) => {
    event.stopImmediatePropagation();
    const data = (event as DragEvent).dataTransfer;
    if (data) data.dropEffect = 'none';
  });
  listen('click', (event) => {
    const target = event.target as Element | null;
    if (target instanceof HTMLInputElement && target.type === 'checkbox') refuse(event);
  });
  return () => abort.abort();
}
