// Synthetic workspace content for benchmarks and performance checks (PLAN.md P2.14).
import { randomUUID } from 'node:crypto';
import { foldForSearch, keysBetween, type BlockChange } from '@mynote/model';
import { applyChanges, type Workspace } from '@mynote/store';

const WORDS =
  'ghi chú hôm nay về dự án mới cần làm xong trước thứ sáu note meeting plan review draft idea'.split(
    ' ',
  );

function sentence(seed: number, length = 12): string {
  const out: string[] = [];
  for (let i = 0; i < length; i += 1) out.push(WORDS[(seed * 31 + i * 7) % WORDS.length]!);
  return out.join(' ');
}

/**
 * Fills a page with `count` blocks: groups of one heading or toggle followed by paragraphs, list
 * items and to-dos, some nested two levels deep. Returns the IDs of the top-level blocks.
 */
export function fillPage(ws: Workspace, pageId: string, count: number): string[] {
  const changes: BlockChange[] = [];
  const top: string[] = [];
  const topKeys = keysBetween(null, null, Math.ceil(count / 10) + 1);
  let made = 0;
  let group = 0;
  while (made < count) {
    const groupId = randomUUID();
    const isToggle = group % 3 === 0;
    changes.push({
      op: 'upsert',
      id: groupId,
      type: isToggle ? 'toggleListItem' : 'heading',
      parentId: pageId,
      sortKey: topKeys[group]!,
      content: [{ type: 'text', text: `Section ${group} ${sentence(group, 4)}`, styles: {} }],
      props: isToggle ? {} : { level: 2 },
    });
    top.push(groupId);
    made += 1;
    const parentForBody = isToggle ? groupId : pageId;
    const bodyKeys = keysBetween(
      isToggle ? null : topKeys[group]!,
      isToggle ? null : (topKeys[group + 1] ?? null),
      9,
    );
    for (let i = 0; i < 9 && made < count; i += 1) {
      const id = randomUUID();
      const kind = i % 3;
      changes.push({
        op: 'upsert',
        id,
        type: kind === 0 ? 'paragraph' : kind === 1 ? 'bulletListItem' : 'checkListItem',
        parentId: parentForBody,
        sortKey: bodyKeys[i]!,
        content: [
          { type: 'text', text: sentence(made), styles: {} },
          { type: 'text', text: ' quan trọng', styles: { bold: true } },
        ],
        props: kind === 2 ? { checked: made % 2 === 0 } : {},
      });
      if (!isToggle) top.push(id);
      made += 1;
    }
    group += 1;
  }
  applyChanges(ws.db, { batchId: randomUUID(), rootId: pageId, changes });
  return top;
}

/** Inserts `count` pages under a parent (pages have their own operations from P3 on). */
export function insertPages(ws: Workspace, parentId: string, count: number): void {
  const insert = ws.sqlite.prepare(
    `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, text, search_text, created_at, updated_at)
     VALUES (?, 'page', ?, ?, NULL, ?, ?, ?, ?, ?)`,
  );
  const last = ws.sqlite
    .prepare<[string], { k: string | null }>(
      'SELECT max(sort_key) AS k FROM blocks WHERE parent_id = ?',
    )
    .get(parentId)?.k;
  const keys = keysBetween(last ?? null, null, count);
  const now = Date.now();
  ws.sqlite.transaction(() => {
    keys.forEach((key, i) => {
      const title = `Trang ${i} ${sentence(i, 3)}`;
      insert.run(
        randomUUID(),
        parentId,
        key,
        JSON.stringify({ title }),
        title,
        foldForSearch(title),
        now,
        now,
      );
    });
  })();
}
