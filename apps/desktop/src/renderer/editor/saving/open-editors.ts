// The live editors (§8.5, §9.2): the active tab's main view and side peek, and those of the few
// tabs kept mounted while hidden (PLAN.md P13.2). Store patches reach all of them here; navigation
// and menus find the editor that shows a page.
import type { TreeChange } from '../../../shared/bridge';

export type EditorRole = 'main' | 'peek';

/** A selection to collect (§14.6), read by `editor/collect-selection.ts`. */
export interface CollectTarget {
  phrase: string;
  /** The sentence around the phrase (`sentenceAround`) and the phrase's offsets in it. */
  sentence: string;
  start: number;
  end: number;
  blockId: string;
  /** The ProseMirror selection, to put back when the card closes. */
  from: number;
  to: number;
}

export type CollectSelection = { ok: true; target: CollectTarget } | { ok: false; reason: string };

export interface EditorHandle {
  role: EditorRole;
  pageId: string;
  /** Whether the editor is on screen: a kept tab's editor stays live while its tab is hidden. */
  shown(): boolean;
  /** Applies a worker operation's result without adding undo steps. */
  applyChange(change: TreeChange): Promise<void>;
  /** Saves what is pending; resolves to false when it could not. */
  flush(): Promise<boolean>;
  /** Opens collapsed toggles above the block, scrolls to it and highlights it. */
  reveal(blockId: string, path: readonly string[]): void;
  focus(): void;
  /** Puts the caret at the end of the block's last text, its children's included, and focuses. */
  caretIn(blockId: string): void;
  /** Turn links into mentions on this page (PLAN.md P11.11), as one undo step. */
  mentionLinks(): Promise<void>;
  /** Whether the focus is in this editor (its text or its block selection). */
  hasFocus(): boolean;
  /** What collecting would take from the selection (§14.6), or why it cannot. */
  readCollect(): CollectSelection;
  /** Saves the block a phrase is collected from, so the worker knows it; false when it could not. */
  prepareCollect(blockId: string): Promise<boolean>;
  /** Puts a text selection back and focuses the editor (after the collect card closes). */
  restoreSelection(from: number, to: number): void;
}

const editors = new Set<EditorHandle>();

export function registerEditor(handle: EditorHandle): () => void {
  editors.add(handle);
  return () => {
    editors.delete(handle);
  };
}

/** Every live editor, shown or kept in a hidden tab. */
export function openEditors(): EditorHandle[] {
  return [...editors];
}

/** The editor on screen that shows the page, if any. */
export function editorFor(pageId: string): EditorHandle | undefined {
  return openEditors().find((e) => e.pageId === pageId && e.shown());
}

/** Sends a worker operation's result to every live editor, hidden ones included. */
export async function applyChangeEverywhere(change: TreeChange): Promise<void> {
  await Promise.all(openEditors().map((e) => e.applyChange(change)));
}

/** Saves every live editor; false when any could not. */
export async function flushEditors(): Promise<boolean> {
  const results = await Promise.all(openEditors().map((e) => e.flush()));
  return results.every(Boolean);
}
