// One-time upgrade of fallback boxes into the types MyNote now edits (§7.4, PLAN P11.13).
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

describe('fallback upgrade (P11.13)', () => {
  it('turns Notion and Markdown boxes for divider, code and quote into those types', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [k1, k2, k3, k4, k5, k6] = keysBetween(null, null, 6);
    const ids = { divider: id(), code: id(), pasted: id(), quote: id(), md: id(), toc: id() };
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
      box(ids.toc, pageId, k6!, {
        sourceSystem: 'notion',
        sourceType: 'table_of_contents',
        text: '',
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
    expect(row(ids.toc).type).toBe('fallback');
    // Search text follows the new type.
    expect(searchBlocks(ws.sqlite, 'chao').map((hit) => hit.id)).toContain(ids.code);
    // Done once: a second run changes nothing.
    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(0);
  });

  it('turns callout boxes into callouts with their icon and colour, keeping their blocks', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [k1, k2, k3, k4] = keysBetween(null, null, 4);
    const ids = { exported: id(), pasted: id(), alert: id(), image: id(), child: id() };
    apply([
      box(ids.exported, pageId, k1!, {
        sourceSystem: 'notion',
        sourceType: 'callout',
        text: 'Ghi chú',
        source: { id: 'n1', icon: '💡', color: 'gray_background' },
      }),
      paragraph(ids.child, ids.exported, 'bên trong'),
      box(ids.pasted, pageId, k2!, {
        sourceSystem: 'notion',
        sourceType: 'callout',
        text: 'Cẩn thận',
        source: { id: 'n2', format: { page_icon: '⚠️', block_color: 'red' } },
      }),
      box(ids.alert, pageId, k3!, {
        sourceSystem: 'markdown',
        sourceType: 'callout',
        text: 'Đừng quên',
        source: { kind: 'warning' },
      }),
      box(ids.image, pageId, k4!, {
        sourceSystem: 'notion',
        sourceType: 'callout',
        text: '',
        source: { id: 'n3', icon: 'https://example.com/i.png' },
      }),
    ]);
    // A workspace that ran the first upgrade (divider, code, quote) before callouts existed.
    ws.sqlite.prepare("UPDATE meta SET value = '1' WHERE key = 'fallback_upgrade_version'").run();

    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(4);

    const stored = (blockId: string) => {
      const r = getRow(ws, blockId)!;
      return { type: r.type, props: JSON.parse(r.props) as unknown };
    };
    expect(stored(ids.exported)).toEqual({ type: 'callout', props: { backgroundColor: 'gray' } });
    expect(JSON.parse(getRow(ws, ids.exported)!.content!)).toEqual([
      { type: 'text', text: 'Ghi chú', styles: {} },
    ]);
    expect(getRow(ws, ids.child)!.parent_id).toBe(ids.exported);
    expect(stored(ids.pasted)).toEqual({
      type: 'callout',
      props: { icon: '⚠️', textColor: 'red' },
    });
    expect(stored(ids.alert)).toEqual({
      type: 'callout',
      props: { icon: '⚠️', backgroundColor: 'yellow' },
    });
    expect(stored(ids.image)).toEqual({ type: 'callout', props: {} });
    expect(searchBlocks(ws.sqlite, 'can than').map((hit) => hit.id)).toContain(ids.pasted);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });

  it('turns equation boxes into block equations, searchable by their source', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const box1 = id();
    const tex = '\\boxed{\\mathbf{u}\\cdot\\mathbf{v}\n=u_1v_1+u_2v_2}';
    apply([
      box(box1, pageId, keysBetween(null, null, 1)[0]!, {
        sourceSystem: 'notion',
        sourceType: 'equation',
        text: tex,
        source: { id: 'n1' },
      }),
    ]);
    // A workspace that ran the callout upgrade (version 2) before equations existed.
    ws.sqlite.prepare("UPDATE meta SET value = '2' WHERE key = 'fallback_upgrade_version'").run();

    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(1);

    const row = getRow(ws, box1)!;
    expect(row.type).toBe('equation');
    expect(JSON.parse(row.props)).toEqual({});
    expect(JSON.parse(row.content!)).toEqual([{ type: 'text', text: tex, styles: {} }]);
    expect(searchBlocks(ws.sqlite, 'mathbf').map((hit) => hit.id)).toContain(box1);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });

  it('turns pasted bookmark, embed, Drive and YouTube boxes into link blocks (P11.12)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const keys = keysBetween(null, null, 4);
    const ids = { bookmark: id(), drive: id(), video: id(), upload: id() };
    const pasted = (blockId: string, key: string, source: Record<string, unknown>) =>
      box(blockId, pageId, key, {
        sourceSystem: 'notion',
        sourceType: source.type,
        text: '',
        source,
      });
    apply([
      pasted(ids.bookmark, keys[0]!, {
        id: 'n1',
        type: 'bookmark',
        properties: { link: [['https://lessons.example/bai-1']], title: [['Bài 1']] },
      }),
      pasted(ids.drive, keys[1]!, {
        id: 'n2',
        type: 'drive',
        format: { drive_properties: { url: 'https://drive.example/file/1' } },
      }),
      pasted(ids.video, keys[2]!, {
        id: 'n3',
        type: 'video',
        properties: { source: [['https://youtu.be/abcdefghijk']] },
      }),
      // A video uploaded to Notion has no lasting address: it stays a box.
      pasted(ids.upload, keys[3]!, {
        id: 'n4',
        type: 'video',
        properties: { source: [['https://files.example/clip.mp4']] },
      }),
    ]);
    // A workspace that ran the equation upgrade (version 3) before these existed.
    ws.sqlite.prepare("UPDATE meta SET value = '3' WHERE key = 'fallback_upgrade_version'").run();

    expect(upgradeFallbackBlocks(ws.sqlite)).toBe(3);

    const read = (blockId: string) => {
      const row = getRow(ws, blockId)!;
      return [row.type, JSON.parse(row.props)];
    };
    expect(read(ids.bookmark)).toEqual([
      'bookmark',
      { url: 'https://lessons.example/bai-1', title: 'Bài 1' },
    ]);
    expect(read(ids.drive)).toEqual(['bookmark', { url: 'https://drive.example/file/1' }]);
    expect(read(ids.video)).toEqual(['embed', { url: 'https://youtu.be/abcdefghijk' }]);
    expect(read(ids.upload)[0]).toBe('fallback');
    expect(searchBlocks(ws.sqlite, 'Bài 1').map((hit) => hit.id)).toContain(ids.bookmark);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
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
