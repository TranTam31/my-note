// Turn links into mentions across a workspace (PLAN.md P11.11): links whose text is their own
// address become web mentions from fetched previews, in one transaction per call; links with
// words of their own, trashed pages and addresses without a preview stay as they are.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keysBetween } from '@mynote/model';
import {
  applyChanges,
  findBareLinks,
  loadTree,
  mentionBareLinks,
  setUpWeek,
  storeAssetBytes,
  trashBlock,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { openTestWorkspace } from '../../helpers/workspace';

const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const ARTICLE = 'https://news.example/bài-viết';
const ARTICLE_STORED = encodeURI(ARTICLE);
const OTHER = 'https://broken.example/page';

const plain = (text: string) => ({ type: 'text', text, styles: {} });
const link = (href: string, text = href) => ({ type: 'link', href, content: [plain(text)] });

function seed(ws: Workspace) {
  const ids = {
    page: randomUUID(),
    first: randomUUID(),
    second: randomUUID(),
    titled: randomUUID(),
    other: randomUUID(),
    gone: randomUUID(),
    goneText: randomUUID(),
  };
  writeImport(ws.db, {
    runId: randomUUID(),
    source: 'notion-html',
    name: 'Export.zip',
    parentId: ws.rootId,
    roots: [
      {
        id: ids.page,
        type: 'page',
        props: { title: 'Videos' },
        content: null,
        children: [
          {
            id: ids.first,
            type: 'paragraph',
            props: {},
            content: [plain('Watch '), link(VIDEO), plain(' now')],
            children: [
              {
                id: ids.second,
                type: 'bulletListItem',
                props: {},
                // The export shows the address decoded; the link keeps it encoded.
                content: [link(ARTICLE_STORED, ARTICLE), plain(' and '), link(VIDEO)],
                children: [],
              },
            ],
          },
          {
            id: ids.titled,
            type: 'paragraph',
            props: {},
            content: [link('https://shop.example/', 'Thế Giới Di Động')],
            children: [],
          },
          {
            id: ids.other,
            type: 'paragraph',
            props: {},
            content: [link(OTHER)],
            children: [],
          },
        ],
      },
      {
        id: ids.gone,
        type: 'page',
        props: { title: 'Trashed' },
        content: null,
        children: [
          {
            id: ids.goneText,
            type: 'paragraph',
            props: {},
            content: [link('https://gone.example/')],
            children: [],
          },
        ],
      },
    ],
    origins: [],
    report: {},
  });
  trashBlock(ws.db, { id: ids.gone });
  return ids;
}

const content = (ws: Workspace, pageId: string, id: string) =>
  loadTree(ws.db, pageId).rows.find((b) => b.id === id)!.content;

describe('turn links into mentions (P11.11)', () => {
  it('counts the bare links of present pages, once per address', () => {
    const { ws } = openTestWorkspace();
    seed(ws);
    const found = findBareLinks(ws.db);
    expect(found.links).toBe(4);
    expect(found.pages).toBe(1);
    expect(found.urls).toEqual([VIDEO, ARTICLE_STORED, OTHER]);
  });

  it('turns bare links with a preview into web mentions and leaves the rest', () => {
    const { ws } = openTestWorkspace();
    const ids = seed(ws);
    const thumbnail = storeAssetBytes(ws, {
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
      source: 'preview',
    }).id;
    const result = mentionBareLinks(ws.db, [
      {
        source: VIDEO,
        preview: {
          url: VIDEO,
          title: 'Never Gonna Give You Up',
          author: 'Rick Astley',
          provider: 'YouTube',
          thumbnailAssetId: thumbnail,
        },
      },
      {
        source: ARTICLE_STORED,
        preview: { url: ARTICLE_STORED, title: 'Bài viết hay', description: 'Mô tả' },
      },
    ]);
    expect(result.links).toBe(3);
    expect(result.blocks).toBe(2);
    expect(result.change.rows.map((r) => r.id).sort()).toEqual([ids.first, ids.second].sort());

    const video = {
      type: 'webMention',
      url: VIDEO,
      title: 'Never Gonna Give You Up',
      author: 'Rick Astley',
      provider: 'YouTube',
      thumbnailAssetId: thumbnail,
    };
    expect(content(ws, ids.page, ids.first)).toEqual([plain('Watch '), video, plain(' now')]);
    expect(content(ws, ids.page, ids.second)).toEqual([
      { type: 'webMention', url: ARTICLE_STORED, title: 'Bài viết hay', description: 'Mô tả' },
      plain(' and '),
      video,
    ]);
    // Words of their own, or no preview: still links.
    expect(content(ws, ids.page, ids.titled)).toEqual([
      link('https://shop.example/', 'Thế Giới Di Động'),
    ]);
    expect(content(ws, ids.page, ids.other)).toEqual([link(OTHER)]);

    // Search finds the mention by its title.
    const row = ws.sqlite.prepare('SELECT text FROM blocks WHERE id = ?').get(ids.first) as {
      text: string;
    };
    expect(row.text).toContain('Never Gonna Give You Up');

    // A second run finds only what is still bare and changes nothing without previews for it.
    expect(findBareLinks(ws.db)).toEqual({ urls: [OTHER], links: 1, pages: 1 });
    expect(mentionBareLinks(ws.db, []).links).toBe(0);
  });

  it('turns bare links in table cells into web mentions, keeping the grid', () => {
    const { ws } = openTestWorkspace();
    const ids = { page: randomUUID(), table: randomUUID() };
    const cell = (content: unknown[]) => ({ id: randomUUID(), content });
    const grid = {
      columns: [{ id: randomUUID() }, { id: randomUUID() }],
      rows: [
        { id: randomUUID(), cells: [cell([plain('Video')]), cell([link(VIDEO)])] },
        { id: randomUUID(), cells: [cell([plain('Other')]), cell([link(OTHER)])] },
      ],
    };
    writeImport(ws.db, {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'Export.zip',
      parentId: ws.rootId,
      roots: [
        {
          id: ids.page,
          type: 'page',
          props: { title: 'Links' },
          content: null,
          children: [{ id: ids.table, type: 'table', props: {}, content: grid, children: [] }],
        },
      ],
      origins: [],
      report: {},
    });
    expect(findBareLinks(ws.db)).toEqual({ urls: [VIDEO, OTHER], links: 2, pages: 1 });

    const result = mentionBareLinks(ws.db, [
      { source: VIDEO, preview: { url: VIDEO, title: 'Never Gonna Give You Up' } },
    ]);
    expect(result).toMatchObject({ links: 1, blocks: 1 });
    const stored = content(ws, ids.page, ids.table) as typeof grid;
    expect(stored.columns).toEqual(grid.columns);
    expect(stored.rows.map((row) => row.id)).toEqual(grid.rows.map((row) => row.id));
    expect(stored.rows[0]!.cells[1]).toEqual({
      ...grid.rows[0]!.cells[1],
      content: [{ type: 'webMention', url: VIDEO, title: 'Never Gonna Give You Up' }],
    });
    expect(stored.rows[1]!.cells[1]).toEqual(grid.rows[1]!.cells[1]);
    const row = ws.sqlite.prepare('SELECT text FROM blocks WHERE id = ?').get(ids.table) as {
      text: string;
    };
    expect(row.text).toContain('Never Gonna Give You Up');
    expect(findBareLinks(ws.db)).toEqual({ urls: [OTHER], links: 1, pages: 1 });
  });

  it("finds the Journal's links, each week standing for a page, and keeps to the Journal when asked", () => {
    const { ws } = openTestWorkspace();
    seed(ws);
    // A link written on a day of a week (journal → week → day → paragraph: no page above it).
    const { week } = setUpWeek(ws.db, { weekStart: '2026-12-14' });
    const day = loadTree(ws.db, week.id).rows.find((row) => row.type === 'journalDay')!;
    const first = loadTree(ws.db, week.id)
      .rows.filter((row) => row.parentId === day.id)
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))[0]!;
    const line = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: week.id,
      changes: [
        {
          op: 'upsert',
          id: line,
          type: 'paragraph',
          parentId: day.id,
          sortKey: keysBetween(null, first.sortKey, 1)[0]!,
          content: [plain('- xem '), link(VIDEO)],
          props: {},
        },
      ],
    });
    const journalId = week.parentId!;

    // The whole workspace: the page's four links and the week's one.
    expect(findBareLinks(ws.db)).toMatchObject({ links: 5, pages: 2 });
    // The Journal alone.
    expect(findBareLinks(ws.db, { rootId: journalId })).toEqual({
      urls: [VIDEO],
      links: 1,
      pages: 1,
    });

    const result = mentionBareLinks(
      ws.db,
      [{ source: VIDEO, preview: { url: VIDEO, title: 'Never Gonna Give You Up' } }],
      { rootId: journalId },
    );
    expect(result).toMatchObject({ links: 1, blocks: 1 });
    expect(content(ws, week.id, line)).toEqual([
      plain('- xem '),
      { type: 'webMention', url: VIDEO, title: 'Never Gonna Give You Up' },
    ]);
    // The page's links to the same address were left as they were.
    expect(findBareLinks(ws.db)).toMatchObject({ links: 4, pages: 1 });
  });
});
