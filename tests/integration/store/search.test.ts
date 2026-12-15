// Full-text search in the store (ARCHITECTURE.md §6.9): the Vietnamese matching rules, the trash,
// page titles first, record pages, and search text kept in step with the index.
import { randomUUID } from 'node:crypto';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { foldForSearch, SEARCH_TEXT_VERSION, type MatchOptions } from '@mynote/model';
import {
  addRecord,
  applyChanges,
  checkWorkspace,
  createDatabase,
  createPage,
  openWorkspace,
  restoreBlock,
  searchBlocks,
  trashBlock,
  updatePage,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import { openTestWorkspace, paragraph } from '../../helpers/workspace';

const id = () => randomUUID();

/** Adds paragraphs to a page; returns their IDs in order. */
function write(ws: Workspace, pageId: string, ...texts: string[]): string[] {
  const ids = texts.map(() => id());
  applyChanges(ws.db, {
    batchId: id(),
    rootId: pageId,
    changes: texts.map((text, i) => paragraph(ids[i]!, pageId, text)),
  });
  return ids;
}

const search = (ws: Workspace, query: string) => searchBlocks(ws.sqlite, query);
const found = (ws: Workspace, query: string) => search(ws, query).map((hit) => hit.id);

describe('search (§6.9)', () => {
  it('follows the Vietnamese rules with and without accents', () => {
    const { ws, pageId } = openTestWorkspace();
    const [viet, ban, bạn, bán, đi, di, nang] = write(
      ws,
      pageId,
      'Học tiếng Việt mỗi ngày',
      'Ban nhạc chơi tối nay',
      'Gặp bạn ở quán cà phê',
      'Bán hàng quý ba',
      'Đi chợ sáng thứ bảy',
      'Di chuyển bằng xe buýt',
      'Chuyến đi Đà Nẵng',
    );
    // Without accents: any accents match.
    expect(found(ws, 'tieng viet')).toEqual([viet]);
    expect(new Set(found(ws, 'ban'))).toEqual(new Set([ban, bạn, bán, di])); // and bằng
    expect(new Set(found(ws, 'di'))).toEqual(new Set([đi, di, nang]));
    expect(found(ws, 'da nang')).toEqual([nang]);
    // With accents: the marks typed must be there, whatever the case (P13.5b).
    expect(found(ws, 'tiếng VIỆT')).toEqual([viet]);
    expect(found(ws, 'bạn')).toEqual([bạn]);
    expect(found(ws, 'bán')).toEqual([bán]);
    expect(new Set(found(ws, 'đi'))).toEqual(new Set([đi, nang]));
    expect(found(ws, 'viêt')).toEqual([viet]); // ê typed; the dot below is free
    // Every word must start a word of the same block.
    expect(found(ws, 'qua')).toEqual([bạn]); // quán, not quý
    expect(new Set(found(ws, 'qu'))).toEqual(new Set([bạn, bán]));
    expect(found(ws, 'chợ thứ')).toEqual([đi]);
    expect(found(ws, 'chợ buýt')).toEqual([]);
    expect(found(ws, 'iệt')).toEqual([]);
    expect(found(ws, '')).toEqual([]);
    expect(found(ws, ' ; ')).toEqual([]);
  });

  it('returns the page to open, the path above it and highlighted text', () => {
    const { ws, pageId } = openTestWorkspace();
    const parent = createPage(ws.db, { parentId: ws.rootId, title: 'Công việc' }).page.id;
    const child = createPage(ws.db, { parentId: parent, title: 'Dự án mới' }).page.id;
    updatePage(ws.db, { id: child, icon: '🚀' });
    const [block] = write(ws, child, 'Hạn chót là thứ sáu tuần sau');
    void pageId;
    expect(search(ws, 'han chot')).toEqual([
      {
        id: block,
        type: 'paragraph',
        isPage: false,
        pageId: child,
        pageTitle: 'Dự án mới',
        pageIcon: '🚀',
        path: ['Công việc'],
        snippet: 'Hạn chót là thứ sáu tuần sau',
        ranges: [
          [0, 3],
          [4, 8],
        ],
      },
    ]);
    expect(search(ws, 'dự án')[0]).toMatchObject({
      id: child,
      isPage: true,
      pageId: child,
      path: ['Công việc'],
      snippet: 'Dự án mới',
      ranges: [
        [0, 2],
        [3, 5],
      ],
    });
  });

  it('puts page titles first, an exact title at the top', () => {
    const { ws, pageId } = openTestWorkspace();
    const [block] = write(ws, pageId, 'Kế hoạch tuần');
    const longer = createPage(ws.db, { parentId: ws.rootId, title: 'Kế hoạch tuần sau nữa' }).page
      .id;
    const exact = createPage(ws.db, { parentId: ws.rootId, title: 'Kế hoạch tuần' }).page.id;
    expect(found(ws, 'ke hoach tuan')).toEqual([exact, longer, block]);
  });

  it('ranks whole words above prefixes among blocks', () => {
    const { ws, pageId } = openTestWorkspace();
    const [prefix, whole] = write(ws, pageId, 'Họpmặt cuối năm', 'Họp cuối năm');
    expect(found(ws, 'họp')).toEqual([whole, prefix]);
  });

  it('skips deleted blocks and everything inside deleted pages, and finds them again on restore', () => {
    const { ws, pageId } = openTestWorkspace();
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sổ tay bí mật' }).page.id;
    const [inside] = write(ws, sub, 'Mật khẩu wifi ở nhà');
    const [deleted, kept] = write(ws, pageId, 'Mật mã cũ', 'Mật ong rừng');
    trashBlock(ws.db, { id: deleted! });
    trashBlock(ws.db, { id: sub });
    expect(found(ws, 'mật')).toEqual([kept]);
    expect(found(ws, 'wifi')).toEqual([]);
    restoreBlock(ws.db, { id: sub });
    expect(new Set(found(ws, 'mật'))).toEqual(new Set([sub, inside, kept]));
  });

  it('finds records by title and blocks inside records, with the database in the path', () => {
    const { ws, pageId } = openTestWorkspace();
    const { database } = createDatabase(ws.db, { parentId: pageId, layout: 'table' });
    const { record } = addRecord(ws.db, { databaseId: database.id, title: 'Sửa máy in' });
    const [note] = write(ws, record.id, 'Gọi kỹ thuật viên');
    expect(search(ws, 'may in')[0]).toMatchObject({
      id: record.id,
      isPage: true,
      path: [expect.any(String), ''],
    });
    expect(search(ws, 'kỹ thuật')[0]).toMatchObject({
      id: note,
      pageId: record.id,
      pageTitle: 'Sửa máy in',
    });
  });

  it('keeps the index in step with edits, page renames and moves', () => {
    const { ws, pageId } = openTestWorkspace();
    const [block] = write(ws, pageId, 'Bản nháp đầu tiên');
    expect(found(ws, 'nháp')).toEqual([block]);
    applyChanges(ws.db, {
      batchId: id(),
      rootId: pageId,
      changes: [{ ...paragraph(block!, pageId, 'Bản cuối cùng'), sortKey: 'a0' }],
    });
    expect(found(ws, 'nháp')).toEqual([]);
    expect(found(ws, 'cuối')).toEqual([block]);
    updatePage(ws.db, { id: pageId, title: 'Trang chính' });
    expect(found(ws, 'trang chinh')).toEqual([pageId]);
  });

  it('finds an accented word behind many newer blocks that differ only in accents', () => {
    const { ws, pageId } = openTestWorkspace();
    const [bán] = write(ws, pageId, 'Bán xe cũ');
    write(ws, pageId, ...Array.from({ length: 400 }, (_, i) => `Gặp bạn số ${i} ở bàn ${i}`));
    expect(found(ws, 'bán')).toEqual([bán]);
    expect(found(ws, 'bán xe')).toEqual([bán]);
    expect(search(ws, 'ban')).toHaveLength(50);
  });

  it('matches case, whole words and every accent with the toggles (P13.5b)', () => {
    const { ws, pageId } = openTestWorkspace();
    const [con, còn, upper, connect, the, thế, thể] = write(
      ws,
      pageId,
      'con mèo nhỏ',
      'còn lại hôm nay',
      'Con đường mới',
      'connect the dots',
      'the end',
      'thế giới',
      'thể thao',
    );
    const with_ = (query: string, match: MatchOptions) =>
      new Set(searchBlocks(ws.sqlite, query, { match }).map((hit) => hit.id));
    expect(with_('con', {})).toEqual(new Set([con, còn, upper, connect]));
    expect(with_('con', { matchAccents: true })).toEqual(new Set([con, upper, connect]));
    expect(with_('con', { matchAccents: true, wholeWord: true })).toEqual(new Set([con, upper]));
    expect(with_('con', { matchAccents: true, wholeWord: true, matchCase: true })).toEqual(
      new Set([con]),
    );
    expect(with_('Con', { matchCase: true })).toEqual(new Set([upper]));
    expect(with_('the', {})).toEqual(new Set([connect, the, thế, thể]));
    expect(with_('the', { wholeWord: true })).toEqual(new Set([connect, the, thế, thể]));
    expect(with_('the', { matchAccents: true })).toEqual(new Set([connect, the]));
    expect(with_('thê', {})).toEqual(new Set([thế, thể]));
    expect(with_('thế', {})).toEqual(new Set([thế]));
    // Snippets mark what the options matched.
    const [hit] = searchBlocks(ws.sqlite, 'con', {
      match: { matchAccents: true, wholeWord: true, matchCase: true },
    });
    expect(hit!.ranges).toEqual([[0, 3]]);
  });

  it('finds partly accented and fully accented words behind many near misses (P13.5b)', () => {
    const { ws, pageId } = openTestWorkspace();
    const [thế, thề] = write(ws, pageId, 'Thế giới rộng', 'Lời thề xưa');
    write(ws, pageId, ...Array.from({ length: 400 }, (_, i) => `the then theo ${i}`));
    expect(found(ws, 'thế')).toEqual([thế]); // the index that keeps accents
    expect(new Set(found(ws, 'thê'))).toEqual(new Set([thế, thề])); // the folded one, filtered
  });

  it('stops at the limit', () => {
    const { ws, pageId } = openTestWorkspace();
    write(ws, pageId, ...Array.from({ length: 80 }, (_, i) => `Ghi chú số ${i}`));
    expect(searchBlocks(ws.sqlite, 'ghi')).toHaveLength(50);
    expect(searchBlocks(ws.sqlite, 'ghi', { limit: 5 })).toHaveLength(5);
  });
});

describe('search text', () => {
  it('stores decomposed text composed, so its words stay whole in the index', () => {
    const { ws, pageId } = openTestWorkspace();
    const [block] = write(ws, pageId, 'Tiếng Việt');
    expect(found(ws, 'tiếng việt')).toEqual([block]);
    expect(found(ws, 'tieng viet')).toEqual([block]);
  });

  it('refreshes search text written by an older version once, at open', () => {
    const { dir, cleanup } = makeTempDir();
    let ws: Workspace | null = null;
    try {
      ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
      const pageId = createPage(ws.db, { parentId: ws.rootId, title: 'Cũ' }).page.id;
      const [block] = write(ws, pageId, 'Tiếng Việt');
      // What the first version wrote: decomposed, so the index that keeps accents split the words
      // at the marks and a query typed with accents found nothing.
      ws.sqlite.prepare('UPDATE blocks SET search_text = text WHERE id = ?').run(block);
      ws.sqlite.prepare("DELETE FROM meta WHERE key = 'search_text_version'").run();
      expect(found(ws, 'tiếng việt')).toEqual([]);
      expect(checkWorkspace(ws.db, ws.sqlite).map((p) => p.kind)).toEqual(['derived-text']);
      ws.close();

      ws = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
      expect(found(ws, 'tiếng việt')).toEqual([block]);
      expect(found(ws, 'tieng viet')).toEqual([block]);
      expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
      expect(
        ws.sqlite.prepare("SELECT value FROM meta WHERE key = 'search_text_version'").get(),
      ).toEqual({ value: String(SEARCH_TEXT_VERSION) });
    } finally {
      ws?.close();
      cleanup();
    }
    expect(foldForSearch('Việt')).toBe('Việt');
  });
});

describe('web mentions found by their address (PLAN.md P12.1)', () => {
  const ARTICLE = 'https://news.example/bai-viet?id=42';
  const VIDEO_PAGE = 'https://lessons.example/watch?v=AbC123xyz';

  /** A paragraph holding text and a web mention showing only its title. */
  function writeMention(ws: Workspace, pageId: string, url: string, title: string): string {
    const block = id();
    applyChanges(ws.db, {
      batchId: id(),
      rootId: pageId,
      changes: [
        {
          ...paragraph(block, pageId, ''),
          content: [
            { type: 'text', text: 'Đọc ', styles: {} },
            { type: 'webMention', url, title },
          ],
        },
      ],
    });
    return block;
  }

  it('finds a mention by the address pasted whole or in part, and still by its title', () => {
    const { ws, pageId } = openTestWorkspace();
    const article = writeMention(ws, pageId, ARTICLE, 'Bài viết hay');
    const video = writeMention(ws, pageId, VIDEO_PAGE, 'Bài giảng đầu tiên');
    write(ws, pageId, 'Không liên quan');
    expect(found(ws, ARTICLE)).toEqual([article]);
    expect(found(ws, 'news.example/bai-viet')).toEqual([article]);
    expect(found(ws, VIDEO_PAGE)).toEqual([video]);
    expect(found(ws, 'abc123xyz')).toEqual([video]);
    expect(found(ws, 'bài viết')).toEqual([article]);
    // The snippet is the text shown, never the hidden address.
    const [hit] = search(ws, ARTICLE);
    expect(hit?.snippet).toBe('Đọc Bài viết hay');
    expect(hit?.ranges).toEqual([]);
    // A different address finds nothing.
    expect(found(ws, 'https://news.example/khac')).toEqual([]);
  });

  it('refreshes mentions stored before addresses were searchable, once, at open', () => {
    const { dir, cleanup } = makeTempDir();
    let ws: Workspace | null = null;
    try {
      ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
      const pageId = createPage(ws.db, { parentId: ws.rootId, title: 'Cũ' }).page.id;
      const block = writeMention(ws, pageId, ARTICLE, 'Bài viết hay');
      // What version 2 wrote: the text alone.
      ws.sqlite.prepare('UPDATE blocks SET search_text = text WHERE id = ?').run(block);
      ws.sqlite.prepare("UPDATE meta SET value = '2' WHERE key = 'search_text_version'").run();
      expect(found(ws, ARTICLE)).toEqual([]);
      ws.close();

      ws = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
      expect(found(ws, ARTICLE)).toEqual([block]);
      expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    } finally {
      ws?.close();
      cleanup();
    }
  });
});

describe('search indexes', () => {
  it('upgrades a workspace made before the prefix and accent indexes', () => {
    const { dir, cleanup } = makeTempDir();
    let ws: Workspace | null = null;
    try {
      // The migrations as they were before 0004.
      const before = join(dir, 'migrations-0003');
      cpSync(STORE_MIGRATIONS, before, { recursive: true });
      rmSync(join(before, '0004_search_prefixes.sql'));
      const journalPath = join(before, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
        entries: { tag: string }[];
      };
      journal.entries = journal.entries.filter((entry) => entry.tag < '0004');
      writeFileSync(journalPath, JSON.stringify(journal));

      const workspaceDir = join(dir, 'workspace');
      ws = openWorkspace({ dir: workspaceDir, create: true, migrationsFolder: before });
      // That schema has no edit history either (0007): write as the code of the time did.
      const old = { history: false };
      const pageId = createPage(ws.db, { parentId: ws.rootId, title: 'Nhật ký' }, old).page.id;
      const block = id();
      applyChanges(
        ws.db,
        { batchId: id(), rootId: pageId, changes: [paragraph(block, pageId, 'Bán xe cũ hôm qua')] },
        old,
      );
      ws.close();

      ws = openWorkspace({ dir: workspaceDir, migrationsFolder: STORE_MIGRATIONS });
      expect(found(ws, 'bán xe')).toEqual([block]);
      expect(found(ws, 'ban xe')).toEqual([block]);
      expect(found(ws, 'nhat')).toEqual([pageId]);
      expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
      // Both indexes follow later writes.
      const [later] = write(ws, pageId, 'Bán nhà');
      expect(new Set(found(ws, 'bán'))).toEqual(new Set([block, later]));
      expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    } finally {
      ws?.close();
      cleanup();
    }
  });

  it('reports an index that no longer matches its blocks', () => {
    const { ws } = openTestWorkspace({ check: false });
    ws.sqlite.exec("INSERT INTO blocks_fts_exact(rowid, search_text) VALUES (999999, 'lạc')");
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([
      expect.objectContaining({ kind: 'search-index' }),
    ]);
  });
});
