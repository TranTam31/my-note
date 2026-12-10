// The live editors of the active tab (main view and side peek, §8.5, §9.2): store patches reach
// them here, and navigation finds an editor that already shows a page.
import type { TreeChange } from '../../../shared/bridge';

export type EditorRole = 'main' | 'peek';

export interface EditorHandle {
  role: EditorRole;
  pageId: string;
  /** Applies a worker operation's result without adding undo steps. */
  applyChange(change: TreeChange): Promise<void>;
  /** Saves what is pending; resolves to false when it could not. */
  flush(): Promise<boolean>;
  /** Opens collapsed toggles above the block, scrolls to it and highlights it. */
  reveal(blockId: string, path: readonly string[]): void;
  focus(): void;
  /** Turn links into mentions on this page (PLAN.md P11.11), as one undo step. */
  mentionLinks(): Promise<void>;
}

const editors = new Map<EditorRole, EditorHandle>();

export function registerEditor(handle: EditorHandle): () => void {
  editors.set(handle.role, handle);
  return () => {
    if (editors.get(handle.role) === handle) editors.delete(handle.role);
  };
}

export function openEditors(): EditorHandle[] {
  return [...editors.values()];
}

export function editorFor(pageId: string): EditorHandle | undefined {
  return openEditors().find((e) => e.pageId === pageId);
}

/** Sends a worker operation's result to every open editor. */
export async function applyChangeEverywhere(change: TreeChange): Promise<void> {
  await Promise.all(openEditors().map((e) => e.applyChange(change)));
}

/** Saves every open editor; false when any could not. */
export async function flushEditors(): Promise<boolean> {
  const results = await Promise.all(openEditors().map((e) => e.flush()));
  return results.every(Boolean);
}
