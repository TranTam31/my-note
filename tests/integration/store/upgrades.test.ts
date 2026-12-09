// One-time upgrade of fallback boxes into the types MyNote now edits (§7.4, PLAN P11.9).
import { randomUUID } from 'node:crypto';
import { keysBetween, type BlockChange } from '@mynote/model';
import {
  checkWorkspace,
  listChildPages,
  openWorkspace,
  searchBlocks,
  upgradeFallbackBlocks,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import { getRow, openTestWorkspace, paragraph } from '../../helpers/workspace';

const id = () => randomUUID();

function box(
  blockId: string,
  parentId: string,
  sortKey: string,
  props: Record<string, unknown>,
): BlockChange {
  return { op: 'upsert', id: blockId, type: 'fallback', parentId, sortKey, content: null, props };
}

/** What an older version wrote: the boxes, and no upgrade recorded yet. */
function forgetUpgrade(ws: Workspace): void {
  ws.sqlite.prepare("DELETE FROM meta WHERE key = 'fallback_upgrade_version'").run();
}

describe('fallback upgrade (P11.9)', () => {
  it('turns Notion and Markdown boxes for divider, code and quote into those types', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [k1, k2, k3, k4, k5, k6] = keysBetween(null, null, 6);
    const ids = { divider: id(), code: id(), pasted: id(), quote: id(), md: id(), callout: id() };
    apply([
      box(ids.divider, pageId, k1!, { sourceSystem: 'notion', sourceType: 'divider', text: '' }),
      box(ids.code, pageId, k2!, {
        sourceSystem: 'notion',
        sourceType: 'code',
        text: 'print("chào")',
        source: { id: 'n1', language: 'Python' },
      }),
      box(ids.pasted, pageId, k3!, {
        sourceSystem: 'notion',
        sourceType: 'code',
        text: 'let a = 1',
        source: { id: 'n2', type: 'code', properties: { language: [['JavaScript']] } },
      }),
      box(ids.quote, pageId, k4!, { sourceSystem: 'notion', sourceType: 'quote', text: 'Đi xa' }),
      box(ids.md, pageId, k5!, {
        sourceSystem: 'markdown',
        sourceType: 'code',
        text: 'echo hi',
        source: { language: '' },
      }),
      box(ids.callout, pageId, k6!, {
        sourceSystem: 'notion',
        sourceType: 'callout',
        text: 'Later',
      }),
    ]);
    forgetUpgrade(ws);

    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(5);

    const row = (blockId: string) => {
      const r = getRow(ws, blockId)!;
      return {
        type: r.type,
        props: JSON.parse(r.props) as unknown,
        content: r.content === null ? null : (JSON.parse(r.content) as unknown),
      };
    };
    expect(row(ids.divider)).toEqual({ type: 'divider', props: {}, content: null });
    expect(row(ids.code)).toEqual({
      type: 'codeBlock',
      props: { language: 'Python' },
      content: [{ type: 'text', text: 'print("chào")', styles: {} }],
    });
    expect(row(ids.pasted).props).toEqual({ language: 'JavaScript' });
    expect(row(ids.md)).toEqual({
      type: 'codeBlock',
      props: {},
      content: [{ type: 'text', text: 'echo hi', styles: {} }],
    });
    expect(row(ids.quote)).toEqual({
      type: 'quote',
      props: {},
      content: [{ type: 'text', text: 'Đi xa', styles: {} }],
    });
    // Not convertible yet: stays a box.
    expect(row(ids.callout).type).toBe('fallback');
    // Search text follows the new type.
    expect(searchBlocks(ws.sqlite, 'chao').map((hit) => hit.id)).toContain(ids.code);
    // Done once: a second run changes nothing.
    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(0);
  });

  it('moves the children of a converted code box out, right after it', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [k1, k2] = keysBetween(null, null, 2);
    const code = id();
    const child = id();
    const next = id();
    apply([
      box(code, pageId, k1!, { sourceSystem: 'notion', sourceType: 'code', text: 'x' }),
      paragraph(child, code, 'inside'),
      paragraph(next, pageId, 'next', k2!),
    ]);
    forgetUpgrade(ws);

    upgradeFallbackBlocks(ws.sqlite);

    const order = ws.sqlite
      .prepare<[string], { id: string }>(
        'SELECT id FROM blocks WHERE parent_id = ? ORDER BY sort_key',
      )
      .all(pageId)
      .map((r) => r.id);
    expect(order).toEqual([code, child, next]);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });

  it('runs when an older workspace is opened', () => {
    const { dir, cleanup } = makeTempDir();
    try {
      let ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
      const pageId = listChildPages(ws.db, ws.rootId)[0]!.id;
      const divider = id();
      ws.sqlite
        .prepare(
          `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, text, search_text, created_at, updated_at)
           VALUES (?, 'fallback', ?, 'a5', NULL, ?, '', '', 1, 1)`,
        )
        .run(
          divider,
          pageId,
          JSON.stringify({ sourceSystem: 'notion', sourceType: 'divider', text: '' }),
        );
      forgetUpgrade(ws);
      ws.close();

      ws = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
      try {
        expect(getRow(ws, divider)!.type).toBe('divider');
        expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
      } finally {
        ws.close();
      }
    } finally {
      cleanup();
    }
  });
});
