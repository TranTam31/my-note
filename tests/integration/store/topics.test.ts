// Topics in the store (PLAN.md P14.6, ARCHITECTURE.md §14.3): the tree on the Journal, changed by
// its own operations; assignments in `props.topics`, mirrored into `block_topics` by triggers for
// every write path; IDs the tree does not define dropped from editor saves and refused by page
// operations; the workspace check comparing the table with the props.
import { randomUUID } from 'node:crypto';
import { topicOutline, type Topic } from '@mynote/model';
import {
  checkWorkspace,
  createPage,
  createTopic,
  deleteTopic,
  duplicatePage,
  findJournal,
  listTopics,
  moveTopic,
  purgeBlocks,
  rebuildBlockTopics,
  resolveTargets,
  StoreError,
  topicTree,
  trashBlock,
  updatePage,
  updateTopic,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { getRow, openTestWorkspace, paragraph } from '../../helpers/workspace';

function tagged(ws: Workspace): { block: string; topic: string }[] {
  return ws.sqlite
    .prepare<[], { block_id: string; topic_id: string }>(
      'SELECT block_id, topic_id FROM block_topics ORDER BY block_id, topic_id',
    )
    .all()
    .map((row) => ({ block: row.block_id, topic: row.topic_id }));
}

const sorted = (rows: { block: string; topic: string }[]) =>
  [...rows].sort((a, b) => (a.block + a.topic < b.block + b.topic ? -1 : 1));

describe('the topic tree', () => {
  it('is created, renamed, recoloured, moved and kept on the Journal', () => {
    const { ws } = openTestWorkspace();
    const music = createTopic(ws.db, { name: '  Music  ', color: 'purple' });
    expect(music).toMatchObject({ name: 'Music', color: 'purple' });
    const piano = createTopic(ws.db, { name: 'Piano', parentId: music.id });
    // A sub-topic takes its parent's colour unless given one.
    expect(piano.color).toBe('purple');
    const study = createTopic(ws.db, { name: 'Study', color: 'blue' });
    const outline = (topics: Topic[]) => topicOutline(topics).map((e) => e.topic.name);
    expect(outline(topicTree(ws.db))).toEqual(['Music', 'Piano', 'Study']);

    updateTopic(ws.db, { id: piano.id, name: 'Đàn piano', color: 'pink' });
    moveTopic(ws.db, { id: study.id, before: music.id });
    const journal = getRow(ws, findJournal(ws.db)!)!;
    const stored = (JSON.parse(journal.props) as { topics: Topic[] }).topics;
    expect(outline(stored)).toEqual(['Study', 'Music', 'Đàn piano']);
    expect(stored.find((t) => t.id === piano.id)).toMatchObject({ color: 'pink' });
    // The Journal is not content: its edited time stays.
    expect(journal.updated_at).toBe(journal.created_at);
  });

  it('refuses a cycle, a clash of names at one level, and an unknown parent', () => {
    const { ws } = openTestWorkspace();
    const music = createTopic(ws.db, { name: 'Music' });
    const piano = createTopic(ws.db, { name: 'Piano', parentId: music.id });
    const technique = createTopic(ws.db, { name: 'Technique', parentId: piano.id });
    expect(() => moveTopic(ws.db, { id: music.id, parentId: technique.id })).toThrow(
      /inside itself/,
    );
    expect(() => moveTopic(ws.db, { id: music.id, parentId: music.id })).toThrow(/inside itself/);
    expect(() => createTopic(ws.db, { name: 'music' })).toThrow(/already a topic/);
    // The same name under another topic is fine.
    createTopic(ws.db, { name: 'Technique' });
    expect(() => createTopic(ws.db, { name: 'X', parentId: randomUUID() })).toThrow(StoreError);
    expect(() => createTopic(ws.db, { name: '   ' })).toThrow(/needs a name/);
    expect(topicTree(ws.db)).toHaveLength(4);
  });

  it('deletes a topic with its sub-topics, or lifts them a level in its place', () => {
    const { ws } = openTestWorkspace();
    const music = createTopic(ws.db, { name: 'Music' });
    const guitar = createTopic(ws.db, { name: 'Guitar', parentId: music.id });
    const songs = createTopic(ws.db, { name: 'Songs', parentId: guitar.id });
    createTopic(ws.db, { name: 'Chords', parentId: guitar.id });
    const piano = createTopic(ws.db, { name: 'Piano', parentId: music.id });

    const lifted = deleteTopic(ws.db, { id: guitar.id, children: 'lift' });
    expect(lifted.removed).toEqual([guitar.id]);
    const names = (parentId?: string) =>
      topicTree(ws.db)
        .filter((t) => t.parentId === parentId)
        .map((t) => t.name);
    expect(names(music.id)).toEqual(['Songs', 'Chords', 'Piano']);

    const gone = deleteTopic(ws.db, { id: music.id, children: 'delete' });
    expect(new Set(gone.removed)).toEqual(
      new Set([music.id, songs.id, piano.id, lifted.topics.find((t) => t.name === 'Chords')!.id]),
    );
    expect(topicTree(ws.db)).toEqual([]);
    // An empty tree is stored as none.
    expect(JSON.parse(getRow(ws, findJournal(ws.db)!)!.props)).toEqual({});
  });
});

describe('assigning topics', () => {
  it('keeps block_topics in step with every write of the props', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const a = createTopic(ws.db, { name: 'A' });
    const b = createTopic(ws.db, { name: 'B' });
    const block = randomUUID();
    apply([{ ...paragraph(block, pageId, 'tagged'), props: { topics: [a.id, b.id] } }]);
    expect(sorted(tagged(ws))).toEqual(
      sorted([
        { block, topic: a.id },
        { block, topic: b.id },
      ]),
    );
    // Untagging and retagging through an editor batch.
    apply([{ ...paragraph(block, pageId, 'tagged'), props: { topics: [b.id] } }]);
    expect(tagged(ws)).toEqual([{ block, topic: b.id }]);
    apply([{ ...paragraph(block, pageId, 'tagged'), props: {} }]);
    expect(tagged(ws)).toEqual([]);

    // A page operation, and a duplicate of the page with its tagged content.
    apply([{ ...paragraph(block, pageId, 'tagged'), props: { topics: [a.id] } }]);
    updatePage(ws.db, { id: pageId, topics: [b.id] });
    expect(resolveTargets(ws.db, [pageId])[0]).toMatchObject({ topics: [b.id] });
    const { page: copy } = duplicatePage(ws.db, { id: pageId });
    const rows = tagged(ws);
    expect(rows).toContainEqual({ block: copy.id, topic: b.id });
    expect(rows.filter((r) => r.topic === a.id)).toHaveLength(2);
    // The check finds the table and the props in agreement.
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });

  it('drops topics the tree does not define from editor saves, and keeps the rest', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const a = createTopic(ws.db, { name: 'A' });
    const known = randomUUID();
    const unknown = randomUUID();
    apply([
      { ...paragraph(known, pageId, 'one'), props: { topics: [randomUUID(), a.id] } },
      { ...paragraph(unknown, pageId, 'two'), props: { topics: [randomUUID()] } },
    ]);
    expect(JSON.parse(getRow(ws, known)!.props)).toEqual({ topics: [a.id] });
    expect(JSON.parse(getRow(ws, unknown)!.props)).toEqual({});
    expect(tagged(ws)).toEqual([{ block: known, topic: a.id }]);
  });

  it('refuses unknown topics in a page operation, and an empty list removes them', () => {
    const { ws, pageId } = openTestWorkspace();
    const a = createTopic(ws.db, { name: 'A' });
    expect(() => updatePage(ws.db, { id: pageId, topics: [randomUUID()] })).toThrow(
      /not defined in the Journal/,
    );
    updatePage(ws.db, { id: pageId, topics: [a.id] });
    const before = getRow(ws, pageId)!;
    updatePage(ws.db, { id: pageId, topics: [] });
    const after = getRow(ws, pageId)!;
    expect(JSON.parse(after.props)).not.toHaveProperty('topics');
    // Classification, not content: "edited" does not move.
    expect(after.updated_at).toBe(before.updated_at);
    expect(tagged(ws)).toEqual([]);
  });

  it('counts live uses only, and a deleted topic is ignored when read', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const a = createTopic(ws.db, { name: 'A' });
    const b = createTopic(ws.db, { name: 'B' });
    apply([
      { ...paragraph(randomUUID(), pageId, 'one'), props: { topics: [a.id] } },
      { ...paragraph(randomUUID(), pageId, 'two'), props: { topics: [a.id, b.id] } },
    ]);
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }).page;
    updatePage(ws.db, { id: sub.id, topics: [a.id] });
    expect(listTopics(ws.db).uses).toEqual({ [a.id]: 3, [b.id]: 1 });
    // A page in the trash takes its uses with it, its content's too.
    apply([{ ...paragraph(randomUUID(), sub.id, 'inside'), props: { topics: [b.id] } }], {
      rootId: sub.id,
    });
    expect(listTopics(ws.db).uses[b.id]).toBe(2);
    trashBlock(ws.db, { id: sub.id });
    expect(listTopics(ws.db).uses).toEqual({ [a.id]: 2, [b.id]: 1 });

    deleteTopic(ws.db, { id: b.id, children: 'lift' });
    expect(listTopics(ws.db).uses).toEqual({ [a.id]: 2 });
    // The block keeps the ID it carried; the check is still clean.
    expect(tagged(ws).filter((r) => r.topic === b.id).length).toBeGreaterThan(0);

    // Purging removes the rows of purged blocks.
    purgeBlocks(ws.db, { ids: [sub.id] });
    expect(tagged(ws).some((r) => r.block === sub.id)).toBe(false);
  });

  it('is rebuilt from the props, and the check reports a table out of step', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const a = createTopic(ws.db, { name: 'A' });
    const block = randomUUID();
    apply([{ ...paragraph(block, pageId, 'one'), props: { topics: [a.id] } }]);
    ws.sqlite.prepare('DELETE FROM block_topics').run();
    ws.sqlite
      .prepare('INSERT INTO block_topics (block_id, topic_id) VALUES (?, ?)')
      .run(pageId, a.id);
    const kinds = checkWorkspace(ws.db, ws.sqlite).map((p) => [p.kind, p.blockId]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        ['topics', pageId],
        ['topics', block],
      ]),
    );
    expect(rebuildBlockTopics(ws.db)).toBe(1);
    expect(tagged(ws)).toEqual([{ block, topic: a.id }]);
  });

  it('never reads the Journal’s own tree as an assignment', () => {
    const { ws } = openTestWorkspace();
    createTopic(ws.db, { name: 'A' });
    createTopic(ws.db, { name: 'B' });
    expect(tagged(ws)).toEqual([]);
  });
});
