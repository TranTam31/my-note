// Editing parity (PLAN.md P4): keyboard rules and block identity (A01–A04), block selection and
// the in-app clipboard (A05–A08), tables (A09), Notion paste (A11), Turn into, Duplicate, moving
// blocks and pages where pages may not go (A15).
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ClipboardSample } from '@mynote/import';
import { keysBetween, type BlockChange } from '@mynote/model';
import { applyChanges, createPage, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import {
  endUndoStep,
  focusEnd,
  shownBlocks,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;
let profile: string | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
});

async function start(prepare?: (ws: Workspace, pageId: string) => void): Promise<Page> {
  if (prepare) profile = preparedProfile(prepare);
  launched = await launchApp(profile ? { userDataDir: profile } : {});
  await waitForWorkspace(launched.page);
  return launched.page;
}

const text = (t: string) => [{ type: 'text', text: t, styles: {} }];

/** Writes blocks onto a page: `[id, type, text, parentId?, props?]`, in order. */
function seed(
  ws: Workspace,
  pageId: string,
  blocks: [string, string, string, (string | undefined)?, object?][],
): void {
  const keys = keysBetween(null, null, blocks.length);
  const changes: BlockChange[] = blocks.map(([id, type, t, parentId, props], i) => ({
    op: 'upsert',
    id,
    type,
    parentId: parentId ?? pageId,
    sortKey: keys[i]!,
    content: type === 'table' ? t : text(t),
    props: props ?? {},
  }));
  applyChanges(ws.db, { batchId: randomUUID(), rootId: pageId, changes });
}

const texts = async (page: Page) => (await shownBlocks(page)).map((b) => b.text);
const ids = async (page: Page) => (await shownBlocks(page)).map((b) => b.id);

/** Clicks into a block's text and puts the caret at its end. */
async function caretIn(page: Page, id: string): Promise<void> {
  await page.locator(`.bn-block-outer[data-id="${id}"] .bn-inline-content`).first().click();
  await page.keyboard.press('End');
}

/** Caret at the end of the last block that has text (pages and placeholders have none). */
async function caretAtLastText(page: Page): Promise<void> {
  await mainView(page).locator('.bn-editor .bn-inline-content:visible').last().click();
  await page.keyboard.press('End');
}

/** The block IDs selected as blocks in the main editor. */
async function selection(page: Page): Promise<string[]> {
  const value = await mainView(page)
    .locator('[data-role="main"]')
    .getAttribute('data-block-selection');
  return value ? value.split(' ') : [];
}

/** Opens the block handle menu of a block. */
async function blockMenu(page: Page, id: string): Promise<void> {
  const outer = page.locator(`.bn-block-outer[data-id="${id}"]`).first();
  await outer.hover({ position: { x: 40, y: 8 } });
  await page.locator('.bn-side-menu [draggable="true"]').click();
}

/** A paste event carrying these formats, as Notion or a spreadsheet would put them on the clipboard. */
async function pasteFormats(page: Page, formats: Record<string, string>): Promise<void> {
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, formats);
}

const notionFixture = (name: string) =>
  (
    JSON.parse(
      readFileSync(join(import.meta.dirname, '../fixtures/notion', `${name}.json`), 'utf8'),
    ) as ClipboardSample
  ).formats;

test('A01, A02: Enter splits with a new ID, Backspace merges, undo and redo keep the IDs; Shift+Enter stays in the block', async () => {
  const page = await start();
  await focusEnd(page);
  await page.keyboard.type('AlphaBeta');
  await endUndoStep(page);
  const [first] = await ids(page);
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  const split = await shownBlocks(page);
  expect(split.map((b) => b.text)).toEqual(['Alpha', 'Beta']);
  expect(split[0]!.id).toBe(first);
  const second = split[1]!.id;
  expect(second).not.toBe(first);
  await endUndoStep(page);

  await page.keyboard.press('Backspace');
  expect(await shownBlocks(page)).toEqual([{ id: first, text: 'AlphaBeta', depth: 0 }]);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect(await shownBlocks(page)).toEqual(split);
  await page.keyboard.press('Control+y');
  expect(await shownBlocks(page)).toEqual([{ id: first, text: 'AlphaBeta', depth: 0 }]);

  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('soft');
  expect(await shownBlocks(page)).toEqual([{ id: first, text: 'AlphaBeta\nsoft', depth: 0 }]);
  await waitForSaved(page);
});

test('A03: a heading from the slash menu is a new block; Turn into keeps the ID; Enter after a heading gives a paragraph', async () => {
  const page = await start();
  await focusEnd(page);
  const [empty] = await ids(page);
  await page.keyboard.type('/heading 2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Title');
  const [heading] = await shownBlocks(page);
  expect(heading!.text).toBe('Title');
  expect(heading!.id).not.toBe(empty);
  await expect(page.locator(`.bn-block-outer[data-id="${heading!.id}"] h2`)).toHaveText('Title');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Body');
  const blocks = await shownBlocks(page);
  await expect(
    page.locator(`.bn-block-outer[data-id="${blocks[1]!.id}"] [data-content-type="paragraph"]`),
  ).toBeVisible();

  // Turn into Heading 1 from the block handle: same ID.
  await blockMenu(page, blocks[1]!.id);
  await page.getByTestId('turn-into').hover();
  await page.getByTestId('turn-into-heading1').click();
  await expect(page.locator(`.bn-block-outer[data-id="${blocks[1]!.id}"] h1`)).toHaveText('Body');
  expect(await ids(page)).toEqual(blocks.map((b) => b.id));
  await waitForSaved(page);
});

test('A04: "- " makes a bullet with the same ID; Enter continues and exits; Tab and Shift+Tab keep IDs', async () => {
  const page = await start();
  await focusEnd(page);
  const [first] = await ids(page);
  await page.keyboard.type('- one');
  await expect(
    page.locator(`.bn-block-outer[data-id="${first}"] [data-content-type="bulletListItem"]`),
  ).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  const [, second] = await ids(page);
  await expect(
    page.locator(`.bn-block-outer[data-id="${second}"] [data-content-type="bulletListItem"]`),
  ).toBeVisible();
  await endUndoStep(page);
  await page.keyboard.press('Tab');
  expect(await shownBlocks(page)).toEqual([
    { id: first, text: 'one', depth: 0 },
    { id: second, text: 'two', depth: 1 },
  ]);
  await page.keyboard.press('Shift+Tab');
  expect((await shownBlocks(page)).map((b) => [b.id, b.depth])).toEqual([
    [first, 0],
    [second, 0],
  ]);
  await page.keyboard.press('Enter');
  const [, , third] = await ids(page);
  await page.keyboard.press('Enter');
  // Enter on an empty bullet turns it into a paragraph with the same ID.
  expect(await ids(page)).toEqual([first, second, third]);
  await expect(
    page.locator(`.bn-block-outer[data-id="${third}"] [data-content-type="paragraph"]`),
  ).toBeVisible();
  await waitForSaved(page);
});

test('A05: five characters copy exactly; Escape and Shift+Up select two blocks; Ctrl+D duplicates them in order; one undo', async () => {
  const page = await start();
  await focusEnd(page);
  await page.keyboard.type('AlphaBeta');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  expect(await texts(page)).toEqual(['AlphaBeta', 'aBeta']);
  await endUndoStep(page);

  const [a, b] = await ids(page);
  await page.keyboard.press('Escape');
  expect(await selection(page)).toEqual([b]);
  await page.keyboard.press('Shift+ArrowUp');
  expect(await selection(page)).toEqual([a, b]);
  await page.keyboard.press('Control+d');
  await expect.poll(() => texts(page)).toEqual(['AlphaBeta', 'aBeta', 'AlphaBeta', 'aBeta']);
  const after = await ids(page);
  expect(after.slice(0, 2)).toEqual([a, b]);
  expect(new Set(after).size).toBe(4);
  expect(await selection(page)).toEqual(after.slice(2));
  await page.keyboard.press('Control+z');
  expect(await ids(page)).toEqual([a, b]);

  // Arrows move the selection; Delete removes the selected blocks; Enter goes back to editing.
  await page.keyboard.press('Escape');
  await caretIn(page, b!);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowUp');
  expect(await selection(page)).toEqual([a]);
  await page.keyboard.press('Delete');
  expect(await ids(page)).toEqual([b]);
  expect(await selection(page)).toEqual([b]);
  await page.keyboard.press('Enter');
  await page.keyboard.type('!');
  expect(await texts(page)).toEqual(['aBeta!']);
  await waitForSaved(page);
});

test('A06, A07: a closed toggle copies its children; a toggle and a table linking to it paste with the link on the copy', async () => {
  const toggle = randomUUID();
  const child = randomUUID();
  const table = randomUUID();
  const page = await start((ws, pageId) => {
    seed(ws, pageId, [
      [toggle, 'toggleListItem', 'Details'],
      [child, 'paragraph', 'hidden child', toggle],
    ]);
    // The table's cell mentions the toggle.
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: table,
          type: 'table',
          parentId: pageId,
          sortKey: 'a2',
          content: {
            columns: [{ id: randomUUID() }],
            rows: [
              {
                id: randomUUID(),
                cells: [{ id: randomUUID(), content: [{ type: 'mention', targetId: toggle }] }],
              },
            ],
          },
          props: {},
        },
      ],
    });
  });
  // The toggle is closed: its child is hidden but still in the document.
  await expect(page.locator(`.bn-block-outer[data-id="${child}"]`)).toBeHidden();
  await caretIn(page, toggle);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowDown');
  expect(await selection(page)).toEqual([toggle, table]);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('ArrowDown');
  expect(await selection(page)).toEqual([table]);
  await page.keyboard.press('Control+v');

  await expect.poll(async () => (await ids(page)).length).toBe(6);
  const [, , , newToggle, newChild, newTable] = await ids(page);
  expect(await texts(page)).toEqual(['Details', 'hidden child', '', 'Details', 'hidden child', '']);
  expect([newToggle, newChild, newTable]).not.toContain(toggle);
  // The pasted table's mention points at the pasted toggle; the original still at the original.
  await expect(
    page.locator(`.bn-block-outer[data-id="${newTable}"] [data-testid="mention"]`),
  ).toHaveAttribute('data-target-id', newToggle!);
  await expect(
    page.locator(`.bn-block-outer[data-id="${table}"] [data-testid="mention"]`),
  ).toHaveAttribute('data-target-id', toggle);
  await waitForSaved(page);

  // After a reload the copy is there with its child and its link.
  await page.reload();
  await waitForWorkspace(page);
  expect(await ids(page)).toEqual([toggle, child, table, newToggle, newChild, newTable]);
});

test('A08: migration paste derives stable IDs, reconnects separate pastes and never overwrites a copy', async () => {
  const toggle = randomUUID();
  const linker = randomUUID();
  const page = await start((ws, pageId) => {
    seed(ws, pageId, [[toggle, 'toggleListItem', 'Target']]);
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: linker,
          type: 'paragraph',
          parentId: pageId,
          sortKey: 'a1',
          content: [
            { type: 'text', text: 'see ', styles: {} },
            { type: 'mention', targetId: toggle },
          ],
          props: {},
        },
      ],
    });
  });
  // Migration paste on, from the slash menu.
  await caretIn(page, linker);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/migration');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('migration-paste')).toBeVisible();

  const copyAndPaste = async (id: string) => {
    await caretIn(page, id);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+c');
    const last = (await ids(page)).at(-1)!;
    await page.keyboard.press('Escape');
    await caretIn(page, last);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+v');
  };
  // First the toggle, then (separately) the paragraph that links to it.
  await copyAndPaste(toggle);
  await expect.poll(async () => (await ids(page)).length).toBe(4);
  const migratedToggle = (await ids(page))[3]!;
  await copyAndPaste(linker);
  await expect.poll(async () => (await ids(page)).length).toBe(5);
  const migratedLinker = (await ids(page))[4]!;
  await expect(
    page.locator(`.bn-block-outer[data-id="${migratedLinker}"] [data-testid="mention"]`),
  ).toHaveAttribute('data-target-id', migratedToggle);
  // The toggle again: its derived ID is taken, so this copy gets a fresh one; links stay on the first.
  await copyAndPaste(toggle);
  await expect.poll(async () => (await ids(page)).length).toBe(6);
  const again = (await ids(page))[5]!;
  expect(again).not.toBe(migratedToggle);
  // Labels follow once the pasted blocks are saved.
  await expect
    .poll(() => texts(page))
    .toEqual(['Target', 'see ↗Target', '', 'Target', 'see ↗Target', 'Target']);

  // Ordinary paste is back once the mode is off: the link points at the original.
  await page.getByTestId('migration-paste').getByRole('button', { name: 'Turn off' }).click();
  await copyAndPaste(linker);
  await expect.poll(async () => (await ids(page)).length).toBe(7);
  const ordinary = (await ids(page))[6]!;
  await expect(
    page.locator(`.bn-block-outer[data-id="${ordinary}"] [data-testid="mention"]`),
  ).toHaveAttribute('data-target-id', toggle);
  await waitForSaved(page);
});

test('A09: table keys, multi-line cells, row and column menus and range paste', async () => {
  const page = await start();
  await focusEnd(page);
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  const table = (await ids(page))[0]!;
  const cells = () =>
    page
      .locator(`.bn-block-outer[data-id="${table}"] tr`)
      .evaluateAll((rows) =>
        rows.map((r) =>
          [...r.querySelectorAll('td, th')].map((c) =>
            (c as HTMLElement).innerText.replace(/\n$/, ''),
          ),
        ),
      );
  const size = async () => {
    const grid = await cells();
    return [grid.length, grid[0]!.length] as const;
  };
  const [rows, columns] = await size();

  await page.keyboard.type('a');
  await page.keyboard.press('Tab');
  await page.keyboard.type('b');
  // Enter moves to the cell below (no new line).
  await page.keyboard.press('Enter');
  await page.keyboard.type('c');
  // Shift+Enter is a new line inside the cell.
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('d');
  let grid = await cells();
  expect(grid[0]!.slice(0, 2)).toEqual(['a', 'b']);
  expect(grid[1]![1]).toBe('c\nd');
  // Enter in the last row and Tab in the last cell stay put: no new row.
  for (let i = 0; i < rows; i += 1) await page.keyboard.press('Enter');
  for (let i = 0; i < columns + 2; i += 1) await page.keyboard.press('Tab');
  expect(await size()).toEqual([rows, columns]);

  // A spreadsheet range pasted at the first cell fills and grows the table.
  await page.locator(`.bn-block-outer[data-id="${table}"] td`).first().click();
  const range = Array.from({ length: rows + 1 }, (_, r) =>
    Array.from({ length: columns + 1 }, (_, c) => `r${r}c${c}`).join('\t'),
  ).join('\n');
  await pasteFormats(page, { 'text/plain': range });
  grid = await cells();
  expect(grid).toHaveLength(rows + 1);
  expect(grid[rows]![columns]).toBe(`r${rows}c${columns}`);
  expect(grid[0]![0]).toBe('r0c0');

  // Row handle: duplicate the first row, make it the header row.
  await page.locator(`.bn-block-outer[data-id="${table}"] td`).first().hover();
  await page.locator('.bn-table-handle').first().click();
  await page.getByTestId('duplicate-row').click();
  grid = await cells();
  expect(grid).toHaveLength(rows + 2);
  expect(grid[1]).toEqual(grid[0]);
  await page.locator(`.bn-block-outer[data-id="${table}"] td`).first().hover();
  await page.locator('.bn-table-handle').first().click();
  await page.getByTestId('header-row').click();
  await expect(page.locator(`.bn-block-outer[data-id="${table}"] th`).first()).toHaveText('r0c0');
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect(await cells()).toEqual(grid);
  await expect(page.locator(`.bn-block-outer[data-id="${table}"] th`).first()).toHaveText('r0c0');
});

test('A11 and Notion paste: blocks, styles and a toggle with children; a database reference is reported, never a success', async () => {
  const page = await start();
  await focusEnd(page);
  await pasteFormats(page, notionFixture('closed-toggle'));
  await expect.poll(() => texts(page)).toEqual(['Details', 'First hidden line', 'Hidden task']);
  expect((await shownBlocks(page)).map((b) => b.depth)).toEqual([0, 1, 1]);
  await expect(page.getByTestId('notice').filter({ hasText: 'problem' })).toHaveCount(0);

  await caretAtLastText(page);
  await page.keyboard.press('Enter');
  await pasteFormats(page, notionFixture('two-blocks'));
  await expect(page.locator('.bn-editor h2')).toHaveText('Plan');
  await expect(page.locator('.bn-editor a[href="https://example.com/docs"]')).toHaveText('docs');

  await caretAtLastText(page);
  await page.keyboard.press('Enter');
  await pasteFormats(page, notionFixture('database-reference'));
  await expect(page.getByTestId('fallback-block')).toContainText('Database (not imported)');
  const notice = page.getByTestId('notice').filter({ hasText: 'Pasted with 1 problem' });
  await expect(notice).toBeVisible();
  await notice.getByTestId('notice-action').click();
  await expect(page.getByTestId('paste-issue')).toHaveAttribute('data-code', 'reference-only');
  await page.keyboard.press('Escape');
  await waitForSaved(page);

  // A table from Notion; after a reload everything is still there, the placeholder too.
  await caretAtLastText(page);
  await page.keyboard.press('Enter');
  await pasteFormats(page, notionFixture('table'));
  await expect(page.locator('.bn-editor table th').first()).toHaveText('Name');
  await waitForSaved(page);
  const before = await shownBlocks(page);
  await page.reload();
  await waitForWorkspace(page);
  expect(await shownBlocks(page)).toEqual(before);
  await expect(page.getByTestId('fallback-block')).toBeVisible();
});

test('A15: Tab, Ctrl+Shift+arrows and drag move several blocks in one undo step; pages never stay where pages may not go', async () => {
  const toggle = randomUUID();
  const inside = randomUUID();
  const p1 = randomUUID();
  const p2 = randomUUID();
  const bullet = randomUUID();
  let sub = '';
  const page = await start((ws, pageId) => {
    seed(ws, pageId, [
      [toggle, 'toggleListItem', 'Toggle', undefined, { open: true }],
      [inside, 'paragraph', 'inside', toggle],
      [p1, 'paragraph', 'one'],
      [p2, 'paragraph', 'two'],
      [bullet, 'bulletListItem', 'item'],
    ]);
    sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }).page.id;
  });
  const tree = async () => (await shownBlocks(page)).map((b) => [b.text || b.id, b.depth]);
  const initial = await tree();

  // Two blocks into the toggle with Tab, then out again with Shift+Tab.
  await caretIn(page, p2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Tab');
  expect(await tree()).toEqual([
    ['Toggle', 0],
    ['inside', 1],
    ['one', 1],
    ['two', 1],
    ['item', 0],
    [sub, 0],
  ]);
  expect(await selection(page)).toEqual([p1, p2]);
  await page.keyboard.press('Control+z');
  expect(await tree()).toEqual(initial);

  // Ctrl+Shift+Up moves both above the toggle.
  await page.keyboard.press('Control+Shift+ArrowUp');
  expect((await tree()).map((t) => t[0])).toEqual(['one', 'two', 'Toggle', 'inside', 'item', sub]);
  await page.keyboard.press('Control+z');
  expect(await tree()).toEqual(initial);

  // Drag both by the handle of the second onto the toggle's child: one undo step.
  const target = page.locator(`.bn-block-outer[data-id="${inside}"]`).first();
  await page
    .locator(`.bn-block-outer[data-id="${p2}"]`)
    .first()
    .hover({ position: { x: 40, y: 8 } });
  const handle = page.locator('.bn-side-menu [draggable="true"]');
  const box = (await target.boundingBox())!;
  const from = (await handle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 3, { steps: 12 });
  await page.mouse.up();
  await expect.poll(tree).toEqual([
    ['Toggle', 0],
    ['inside', 1],
    ['one', 1],
    ['two', 1],
    ['item', 0],
    [sub, 0],
  ]);
  await page.keyboard.press('Escape');
  await caretIn(page, inside);
  await page.keyboard.press('Control+z');
  expect(await tree()).toEqual(initial);

  // A page indented under a list item goes back out; under a toggle it stays.
  await caretIn(page, bullet);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  expect(await selection(page)).toEqual([sub]);
  await page.keyboard.press('Tab');
  expect(await tree()).toEqual(initial);
  await page.keyboard.press('Control+Shift+ArrowUp');
  await page.keyboard.press('Control+Shift+ArrowUp');
  await page.keyboard.press('Control+Shift+ArrowUp');
  await page.keyboard.press('Tab');
  expect(await tree()).toEqual([
    ['Toggle', 0],
    ['inside', 1],
    [sub, 1],
    ['one', 0],
    ['two', 0],
    ['item', 0],
  ]);
  // Turning the toggle into a paragraph moves its page out, right after it (§6.5).
  await blockMenu(page, toggle);
  await page.getByTestId('turn-into').hover();
  await page.getByTestId('turn-into-paragraph').click();
  expect(await tree()).toEqual([
    ['Toggle', 0],
    ['inside', 1],
    [sub, 0],
    ['one', 0],
    ['two', 0],
    ['item', 0],
  ]);
  await waitForSaved(page);
  await page.reload();
  await waitForWorkspace(page);
  expect((await tree()).map((t) => t[0])).toEqual(['Toggle', 'inside', sub, 'one', 'two', 'item']);
});

test('cut and paste of a page block moves the page; copy and paste copies it; Duplicate and Move to', async () => {
  let other = '';
  let sub = '';
  const page = await start((ws, pageId) => {
    seed(ws, pageId, [[randomUUID(), 'paragraph', 'first']]);
    sub = createPage(ws.db, { parentId: pageId, title: 'Moving page' }).page.id;
    seed(ws, sub, [[randomUUID(), 'paragraph', 'body of the page']]);
    other = addPage(ws, ws.rootId, 'Other');
  });
  const subBlock = page.locator(`[data-testid="page-block"][data-page-id="${sub}"]`);
  await expect(subBlock).toContainText('Moving page');

  const first = (await ids(page))[0]!;
  /** Selects the original page block as a block: Escape on the line above, then Down. */
  const selectSub = async () => {
    await caretIn(page, first);
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowDown');
    expect(await selection(page)).toEqual([sub]);
  };

  // Copy and paste: a new page with the same title and a copy of its body.
  await selectSub();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(mainView(page).getByTestId('page-block')).toHaveCount(2);
  const copy = (await mainView(page)
    .getByTestId('page-block')
    .nth(1)
    .getAttribute('data-page-id'))!;
  expect(copy).not.toBe(sub);
  await expect(mainView(page).getByTestId('page-block').nth(1)).toContainText('Moving page');
  await page.keyboard.press('Escape');

  // Duplicate from the block handle: "Moving page (1)" right after the original.
  await blockMenu(page, sub);
  await page.getByTestId('block-duplicate').click();
  await expect(mainView(page).getByTestId('page-block')).toHaveCount(3);
  await expect(mainView(page).getByTestId('page-block').nth(1)).toContainText('Moving page (1)');
  await page.keyboard.press('Escape');

  // Cut the original and paste it on another page: same ID, body kept, not in the trash.
  await selectSub();
  await page.keyboard.press('Control+x');
  await expect(subBlock).toHaveCount(0);
  await expect(page.getByTestId('notice').filter({ hasText: 'trash' })).toHaveCount(0);
  await waitForSaved(page);
  await sidebarRow(page, 'Other').getByTestId('sidebar-link').click();
  await expectMainPage(page, 'Other');
  await focusEnd(page);
  await page.keyboard.press('Control+v');
  await expect(
    mainView(page).locator(`[data-testid="page-block"][data-page-id="${sub}"]`),
  ).toBeVisible();
  await mainView(page).locator(`[data-testid="page-block"][data-page-id="${sub}"]`).click();
  await expectMainPage(page, 'Moving page');
  expect(await texts(page)).toEqual(['body of the page']);

  // Move to… sends a block to another page.
  const [body] = await ids(page);
  await blockMenu(page, body!);
  await page.getByTestId('block-move-to').click();
  await page.getByTestId('page-picker-input').fill('Other');
  await page.getByTestId('page-picker-option').filter({ hasText: 'Other' }).first().click();
  await expect(page.getByTestId('notice').filter({ hasText: 'Moved to Other' })).toBeVisible();
  await expect.poll(() => ids(page)).not.toContain(body);
  void other;
});
