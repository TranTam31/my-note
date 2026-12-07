import { randomUUID } from 'node:crypto';
import { checkWorkspace } from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { insertPage, openTestWorkspace, paragraph, plain } from '../../helpers/workspace';

describe('checkWorkspace', () => {
  it('reports nothing for a healthy workspace', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    apply([paragraph(randomUUID(), pageId, 'fine')]);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });

  it('reports each broken invariant', () => {
    const { ws, pageId, apply } = openTestWorkspace({ check: false });
    const [a, b, bad, stale] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    apply([
      paragraph(a, pageId, 'a'),
      paragraph(b, a, 'b'),
      paragraph(bad, pageId, 'bad'),
      paragraph(stale, pageId, 'stale'),
    ]);
    const child = insertPage(ws, pageId, 'Child');
    const run = (statement: string, ...params: unknown[]) =>
      ws.sqlite.prepare(statement).run(...params);

    ws.sqlite.pragma('foreign_keys = OFF');
    run('UPDATE blocks SET parent_id = ? WHERE id = ?', b, a); // cycle a ⇄ b
    run('UPDATE blocks SET parent_id = ? WHERE id = ?', bad, child); // page inside a paragraph
    run(`UPDATE blocks SET props = '{"textColor":"chartreuse"}' WHERE id = ?`, bad);
    run('UPDATE blocks SET text = ? WHERE id = ?', 'not what the content says', stale);
    run('INSERT INTO block_links (source_id, target_id) VALUES (?, ?)', stale, randomUUID());
    run(
      `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, created_at, updated_at)
       VALUES (?, 'paragraph', ?, 'a0', ?, '{}', 0, 0)`,
      randomUUID(),
      randomUUID(),
      JSON.stringify(plain('orphan')),
    );
    run(
      `INSERT INTO blocks (id, type, parent_id, sort_key, props, created_at, updated_at)
       VALUES (?, 'video', ?, 'a0', '{}', 0, 0)`,
      randomUUID(),
      pageId,
    );
    run(
      `INSERT INTO blocks (id, type, parent_id, sort_key, props, created_at, updated_at)
       VALUES (?, 'workspace', NULL, 'a0', '{}', 0, 0)`,
      randomUUID(),
    );
    // Break the search index behind the triggers' back.
    run(
      "INSERT INTO blocks_fts(blocks_fts, rowid, search_text) VALUES ('delete', (SELECT seq FROM blocks WHERE id = ?), 'a')",
      a,
    );

    const kinds = new Set(checkWorkspace(ws.db, ws.sqlite).map((p) => p.kind));
    expect([...kinds].sort()).toEqual(
      [
        'containment',
        'cycle',
        'derived-text',
        'invalid-props',
        'links',
        'missing-parent',
        'root',
        'search-index',
        'unknown-type',
      ].sort(),
    );
  });
});
