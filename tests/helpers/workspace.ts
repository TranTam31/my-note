import { randomUUID } from 'node:crypto';
import {
  blockTypes,
  foldForSearch,
  keyBetween,
  termKey,
  type BlockChange,
  type TermContext,
} from '@mynote/model';
import {
  applyChanges,
  checkWorkspace,
  derivedText,
  findVocabulary,
  listChildPages,
  schema,
  openWorkspace,
  type ApplyOptions,
  type Workspace,
} from '@mynote/store';
import { expect, onTestFinished } from 'vitest';
import { makeTempDir, STORE_MIGRATIONS } from './temp-dir';

export interface TestWorkspace {
  ws: Workspace;
  dir: string;
  /** The starter page every new workspace has. */
  pageId: string;
  apply(
    changes: BlockChange[],
    options?: ApplyOptions & { batchId?: string; rootId?: string },
  ): number;
}

/**
 * Opens a fresh workspace in a temporary folder. When the test finishes, the workspace check
 * (ARCHITECTURE.md §6.11) must report nothing, then the workspace is closed and removed.
 */
export function openTestWorkspace(options: { check?: boolean } = {}): TestWorkspace {
  const { dir, cleanup } = makeTempDir();
  const ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
  onTestFinished(() => {
    try {
      if (options.check !== false) expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    } finally {
      ws.close();
      cleanup();
    }
  });
  const pageId = listChildPages(ws.db, ws.rootId)[0]!.id;
  return {
    ws,
    dir,
    pageId,
    apply: (changes, extra = {}) =>
      applyChanges(
        ws.db,
        { batchId: extra.batchId ?? randomUUID(), rootId: extra.rootId ?? pageId, changes },
        extra,
      ).rowsWritten,
  };
}

/** Rich text with one plain run. */
export const plain = (text: string) => [{ type: 'text' as const, text, styles: {} }];

let keyCounter: string | null = null;
/** Increasing sort keys for tests that do not care about positions. */
export function nextKey(): string {
  keyCounter = keyBetween(keyCounter, null);
  return keyCounter;
}

export function paragraph(
  id: string,
  parentId: string,
  text: string,
  sortKey = nextKey(),
): Extract<BlockChange, { op: 'upsert' }> {
  return {
    op: 'upsert',
    id,
    type: 'paragraph',
    parentId,
    sortKey,
    content: plain(text),
    props: {},
  };
}

/** Inserts a page directly (page operations arrive in P3). */
export function insertPage(
  ws: Workspace,
  parentId: string,
  title: string,
  now = Date.now(),
): string {
  const id = randomUUID();
  const props = { title };
  const text = blockTypes.get('page')!.text({ props, content: null });
  ws.sqlite
    .prepare(
      `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, text, search_text, created_at, updated_at)
       VALUES (?, 'page', ?, ?, NULL, ?, ?, ?, ?, ?)`,
    )
    .run(id, parentId, nextKey(), JSON.stringify(props), text, foldForSearch(text), now, now);
  return id;
}

export interface StoredRow {
  id: string;
  type: string;
  parent_id: string | null;
  sort_key: string;
  content: string | null;
  props: string;
  text: string;
  search_text: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export function getRow(ws: Workspace, id: string): StoredRow | undefined {
  return ws.sqlite.prepare<[string], StoredRow>('SELECT * FROM blocks WHERE id = ?').get(id);
}

export function countRows(ws: Workspace): number {
  return ws.sqlite.prepare<[], { n: number }>('SELECT count(*) AS n FROM blocks').get()!.n;
}

/**
 * Writes an English study term (§14.6) as the term operations will: one row under the
 * vocabulary, which must exist (`setUpStudy`). Returns its ID.
 */
export function insertTerm(
  ws: Workspace,
  phrase: string,
  extra: { meaning?: string; contexts?: TermContext[] } = {},
): string {
  const props = { phrase, key: termKey(phrase), contexts: [], ...extra };
  const id = randomUUID();
  ws.db
    .insert(schema.blocks)
    .values({
      id,
      type: 'term',
      parentId: findVocabulary(ws.db)!,
      sortKey: nextKey(),
      content: null,
      props,
      ...derivedText(blockTypes.get('term')!, props, null),
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  return id;
}
