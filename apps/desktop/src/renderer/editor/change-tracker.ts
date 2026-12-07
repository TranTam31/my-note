// Dirty set and deleted set for one editor (ARCHITECTURE.md §8.2), turned into batches for the
// save queue. Reads the editor through plain functions, so it is unit-tested without BlockNote.
import {
  blockTypes,
  buildBatch,
  documentViewFromBlocks,
  newId,
  type BlockRow,
  type EditorBlock,
} from '@mynote/model';
import type { PreparedBatch } from './save-queue';

/** A change as BlockNote's `getChanges()` reports it, reduced to what the tracker reads. */
export interface EditorChange {
  type: 'insert' | 'delete' | 'update' | 'move';
  block: EditorBlock;
}

export interface ChangeTrackerOptions {
  rootId: string;
  /** Rows the editor was loaded from: their keys and contents are the saved state. */
  rows: readonly BlockRow[];
  getDocument(): EditorBlock[];
  /** UI state kept outside BlockNote's blocks (a toggle being open). */
  uiState?(block: EditorBlock): Record<string, unknown>;
}

export class ChangeTracker {
  private readonly dirty = new Set<string>();
  private readonly deleted = new Set<string>();
  private readonly sortKeys = new Map<string, string>();
  private readonly contents = new Map<string, unknown>();
  /** Set while MyNote changes the editor itself (store patches, §8.5): those are not edits. */
  private muted = 0;

  constructor(private readonly options: ChangeTrackerOptions) {
    for (const row of options.rows) {
      this.sortKeys.set(row.id, row.sortKey);
      this.contents.set(row.id, row.content);
    }
  }

  get hasChanges(): boolean {
    return this.dirty.size > 0 || this.deleted.size > 0;
  }

  /** Runs `fn` without recording the changes it makes. */
  withoutTracking(fn: () => void): void {
    this.muted += 1;
    try {
      fn();
    } finally {
      this.muted -= 1;
    }
  }

  /** Records BlockNote changes. Returns true when anything needs saving. */
  record(changes: readonly EditorChange[]): boolean {
    if (this.muted > 0) return false;
    for (const change of changes) {
      switch (change.type) {
        case 'insert':
          this.markSubtree(change.block);
          break;
        case 'update':
        case 'move':
          this.markDirty(change.block.id);
          break;
        case 'delete':
          this.dirty.delete(change.block.id);
          this.deleted.add(change.block.id);
          break;
      }
    }
    return changes.length > 0;
  }

  /** `id → sort_key` of the saved blocks, for placing store patches (§8.5). */
  get savedKeys(): ReadonlyMap<string, string> {
    return this.sortKeys;
  }

  /** A row the store wrote itself (a patch): it is saved as it is, nothing to send. */
  adopt(row: BlockRow): void {
    this.sortKeys.set(row.id, row.sortKey);
    this.contents.set(row.id, row.content);
    this.dirty.delete(row.id);
    this.deleted.delete(row.id);
  }

  /** Blocks a patch took out of the editor: the store already knows, nothing to send. */
  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.sortKeys.delete(id);
      this.contents.delete(id);
      this.dirty.delete(id);
      this.deleted.delete(id);
    }
  }

  /** Marks one block for saving (for state BlockNote does not report, such as a toggle opening). */
  markDirty(id: string): void {
    this.deleted.delete(id);
    this.dirty.add(id);
  }

  private markSubtree(block: EditorBlock): void {
    const stack = [block];
    while (stack.length > 0) {
      const current = stack.pop()!;
      this.markDirty(current.id);
      stack.push(...current.children);
    }
  }

  /** Takes the dirty set as a batch; the save queue commits or rolls it back. */
  take(): PreparedBatch | null {
    if (!this.hasChanges) return null;
    const dirty = new Set(this.dirty);
    const deleted = new Set(this.deleted);
    this.dirty.clear();
    this.deleted.clear();
    const rollback = () => {
      for (const id of dirty) if (!this.deleted.has(id)) this.dirty.add(id);
      for (const id of deleted) if (!this.dirty.has(id)) this.deleted.add(id);
    };
    let built;
    try {
      built = buildBatch({
        registry: blockTypes,
        rootId: this.options.rootId,
        view: documentViewFromBlocks(this.options.rootId, this.options.getDocument()),
        state: { sortKeys: this.sortKeys, contents: this.contents },
        dirty,
        deleted,
        ...(this.options.uiState ? { uiState: this.options.uiState } : {}),
      });
    } catch (error) {
      rollback();
      throw error;
    }
    if (built.changes.length === 0) return null;
    return {
      request: { batchId: newId(), rootId: this.options.rootId, changes: built.changes },
      commit: () => {
        for (const [id, key] of built.sortKeys) this.sortKeys.set(id, key);
        for (const [id, content] of built.contents) this.contents.set(id, content);
        for (const id of built.removed) {
          this.sortKeys.delete(id);
          this.contents.delete(id);
        }
      },
      rollback,
    };
  }
}
