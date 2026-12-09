// Selecting blocks with the mouse (PLAN.md P11.8, ARCHITECTURE.md §3.2): a click on the handle
// selects its block; a box dragged from empty space selects what it touches, Shift flips it;
// Shift+click and Alt+Shift+click extend and toggle; every block action then applies to the whole
// selection, blocks it skips included, as one undo step.
import { randomUUID } from 'node:crypto';
import { applyChanges } from '@mynote/store';
import { keysBetween, type BlockChange } from '@mynote/model';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

interface Seed {
  text: string;
  type?: string;
  props?: Record<string, unknown>;
  children?: Seed[];
  /** Blocks side by side: a column list whose columns hold these blocks. */
  columns?: Seed[][];
}

/** A profile with a page "Chọn" holding these blocks, and an empty page "Đích". */
function profileWith(blocks: Seed[]): string {
  return preparedProfile((ws) => {
    const pageId = addPage(ws, ws.rootId, 'Chọn');
    addPage(ws, ws.rootId, 'Đích');
    const changes: BlockChange[] = [];
    const keys = keysBetween(null, null, Math.max(blocks.length, 8));
    const add = (seed: Seed, parentId: string, i: number) => {
      const id = randomUUID();
      const sortKey = keys[i]!;
      if (seed.columns) {
        changes.push({
          op: 'upsert',
          id,
          type: 'columnList',
          parentId,
          sortKey,
          props: {},
          content: null,
        });
        seed.columns.forEach((column, c) => {
          const columnId = randomUUID();
          changes.push({
            op: 'upsert',
            id: columnId,
            type: 'column',
            parentId: id,
            sortKey: keys[c]!,
            props: {},
            content: null,
          });
          column.forEach((inner, j) => add(inner, columnId, j));
        });
        return;
      }
      changes.push({
        op: 'upsert',
        id,
        type: seed.type ?? 'paragraph',
        parentId,
        sortKey,
        props: seed.props ?? {},
        content: [{ type: 'text', text: seed.text, styles: {} }],
      });
      seed.children?.forEach((child, j) => add(child, id, j));
    };
    blocks.forEach((seed, i) => add(seed, pageId, i));
    applyChanges(ws.db, { batchId: randomUUID(), rootId: pageId, changes });
  });
}

const plain = (...texts: string[]): Seed[] => texts.map((text) => ({ text }));

async function openPage(profile: string): Promise<Page> {
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Chọn').click();
  await expectMainPage(page, 'Chọn');
  return page;
}

const blockWith = (page: Page, text: string) =>
  page
    .locator('[data-role="main"] .bn-block-outer')
    .filter({ has: page.locator(`.bn-inline-content:text-is("${text}")`) })
    .last();

const lineOf = async (page: Page, text: string) =>
  (await blockWith(page, text).locator('.bn-inline-content').first().boundingBox())!;

/** The selected blocks, by their own text, in order. */
function selected(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const editor = document.querySelector('[data-role="main"]')!;
    const ids = (editor.getAttribute('data-block-selection') ?? '').split(' ').filter(Boolean);
    return ids.map((id) => {
      const block = editor.querySelector(`[data-id="${id}"]`);
      if (!block) return '?';
      if (block.getAttribute('data-node-type') === 'columnList') return '[columns]';
      const own = [...block.querySelectorAll('.bn-inline-content')].find(
        (c) => c.closest('.bn-block-outer') === block,
      );
      return own?.textContent ?? '?';
    });
  });
}

/** The page's blocks by their text, children in braces and columns as `[a | b]`. */
function layout(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sel = '.bn-block-outer, [data-node-type="columnList"], [data-node-type="column"]';
    const root = document.querySelector('[data-role="main"] .bn-editor')!;
    const kids = (holder: Element | null) =>
      [...(holder ?? root).querySelectorAll(sel)].filter(
        (e) => (e.parentElement?.closest(sel) ?? null) === holder,
      );
    const describe = (e: Element): string => {
      const type = e.getAttribute('data-node-type');
      if (type === 'columnList') return `[${kids(e).map(describe).join(' | ')}]`;
      if (type === 'column') return kids(e).map(describe).join(', ');
      const own = [...e.querySelectorAll('.bn-inline-content')].find(
        (c) => c.closest('.bn-block-outer') === e,
      );
      const inner = kids(e);
      const text = own?.textContent ?? '';
      return inner.length ? `${text} {${inner.map(describe).join(', ')}}` : text;
    };
    return kids(null).map(describe);
  });
}

/** Empty space in the page's margins: left of the text column, or right of it. */
async function margin(page: Page, side: 'left' | 'right'): Promise<number> {
  const view = (await page.getByTestId('main-view').boundingBox())!;
  const editor = (await page.locator('[data-role="main"] .bn-editor').boundingBox())!;
  return side === 'left'
    ? (view.x + editor.x) / 2
    : (editor.x + editor.width + view.x + view.width - 16) / 2;
}

async function dragBox(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  { shift = false }: { shift?: boolean } = {},
): Promise<void> {
  if (shift) await page.keyboard.down('Shift');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  if (shift) await page.keyboard.up('Shift');
}

/** Hovers a block until BlockNote shows its handle (⋮⋮) beside it. */
async function showHandle(page: Page, text: string) {
  const line = blockWith(page, text).locator('.bn-inline-content').first();
  const handle = page.locator('.bn-side-menu [draggable="true"]');
  // BlockNote waits a moment before moving the handle when the pointer heads for an open one,
  // and hides it on a key press until the mouse moves again: each try moves a little.
  let nudge = 0;
  await expect
    .poll(async () => {
      nudge = (nudge + 1) % 4;
      await line.hover({ position: { x: 4 + nudge * 2, y: 6 } });
      const [h, b] = [await handle.boundingBox(), await line.boundingBox()];
      return (
        !!h && !!b && h.y + h.height / 2 >= b.y - 2 && h.y + h.height / 2 <= b.y + b.height + 2
      );
    })
    .toBe(true);
  return (await handle.boundingBox())!;
}

/** Presses a block's handle (⋮⋮), which selects it and opens the block menu. */
async function clickHandle(page: Page, text: string, modifiers: ('Shift' | 'Alt')[] = []) {
  await showHandle(page, text);
  await page.locator('.bn-side-menu [draggable="true"]').click({ modifiers });
  // The menu opens a frame later; a person sees it before pressing a key.
  if (modifiers.length === 0) await expect(page.getByTestId('block-duplicate')).toBeVisible();
}

/** Adds or removes blocks with Alt+Shift+click on their text. */
async function pick(page: Page, ...texts: string[]) {
  for (const text of texts) {
    await blockWith(page, text)
      .locator('.bn-inline-content')
      .first()
      .click({ modifiers: ['Alt', 'Shift'] });
  }
}

/** Selects exactly these blocks: Escape ends the selection there was, then Alt+Shift+clicks. */
async function selectOnly(page: Page, ...texts: string[]) {
  if ((await selected(page)).length > 0) await page.keyboard.press('Escape');
  await expect.poll(() => selected(page)).toEqual([]);
  await pick(page, ...texts);
  await expect.poll(() => selected(page)).toEqual(texts);
}

test('a click on the handle selects the block; Delete then removes it', async () => {
  const page = await openPage(profileWith(plain('Một', 'Hai', 'Ba')));
  await clickHandle(page, 'Hai');
  await expect(page.getByTestId('block-duplicate')).toBeVisible();
  await expect.poll(() => selected(page)).toEqual(['Hai']);
  // Closing the menu keeps the block selected, so Delete removes it.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('block-duplicate')).toBeHidden();
  await expect.poll(() => selected(page)).toEqual(['Hai']);
  // Drawn as a tint inset from the block's top and bottom, so selected neighbours stay apart.
  const [tint, block] = [
    (await page.getByTestId('selection-tint').boundingBox())!,
    (await blockWith(page, 'Hai').locator(':scope > .bn-block').boundingBox())!,
  ];
  expect(Math.round(tint.y - block.y)).toBe(2);
  expect(Math.round(block.y + block.height - (tint.y + tint.height))).toBe(2);
  await page.keyboard.press('Delete');
  expect(await layout(page)).toEqual(['Một', 'Ba']);
  // Nothing stays selected; Ctrl+Z brings the block back at once.
  await expect.poll(() => selected(page)).toEqual([]);
  await expect(page.getByTestId('selection-tint')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['Một', 'Hai', 'Ba']);
  await endUndoStep(page);

  // Delete while the menu is open closes it and deletes the block, as in Notion.
  await clickHandle(page, 'Ba');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('block-duplicate')).toBeHidden();
  expect(await layout(page)).toEqual(['Một', 'Hai']);
  await expect.poll(() => selected(page)).toEqual([]);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['Một', 'Hai', 'Ba']);

  // A click in the text goes back to editing; Backspace then edits text again.
  await blockWith(page, 'Ba').locator('.bn-inline-content').click();
  await expect.poll(() => selected(page)).toEqual([]);
  await clickHandle(page, 'Một');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  expect(await layout(page)).toEqual(['Hai', 'Ba']);
  await waitForSaved(page);
});

test('a box dragged from either margin or below the blocks selects what it touches', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D', 'E')));
  const editor = (await page.locator('[data-role="main"] .bn-editor').boundingBox())!;
  const middle = editor.x + editor.width / 2;
  const [a, c, e] = [await lineOf(page, 'A'), await lineOf(page, 'C'), await lineOf(page, 'E')];

  // From the left margin above A down into C.
  await dragBox(
    page,
    { x: await margin(page, 'left'), y: a.y - 4 },
    { x: middle, y: c.y + c.height / 2 },
  );
  await expect.poll(() => selected(page)).toEqual(['A', 'B', 'C']);
  await expect(page.getByTestId('selection-box')).toHaveCount(0);

  // From the right margin: a new box replaces the selection.
  const d = await lineOf(page, 'D');
  await dragBox(
    page,
    { x: await margin(page, 'right'), y: d.y + 2 },
    { x: middle, y: e.y + e.height / 2 },
  );
  await expect.poll(() => selected(page)).toEqual(['D', 'E']);

  // From the empty space below the last block, up into B; the box shrinks as the mouse returns.
  const below = { x: middle, y: e.y + e.height + 60 };
  const b = await lineOf(page, 'B');
  await page.mouse.move(below.x, below.y);
  await page.mouse.down();
  await page.mouse.move(middle, b.y + 4, { steps: 10 });
  await expect.poll(() => selected(page)).toEqual(['B', 'C', 'D', 'E']);
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await page.mouse.move(middle, d.y + 4, { steps: 6 });
  await expect.poll(() => selected(page)).toEqual(['D', 'E']);
  await page.mouse.up();

  // Then the selection takes keys as any block selection does.
  await page.keyboard.press('Delete');
  expect(await layout(page)).toEqual(['A', 'B', 'C']);

  // A click in the margin clears the selection; a press on text selects text, not blocks.
  await dragBox(page, { x: await margin(page, 'left'), y: a.y }, { x: middle, y: a.y + 4 });
  await expect.poll(() => selected(page)).toEqual(['A']);
  await page.mouse.click(await margin(page, 'left'), a.y);
  await expect.poll(() => selected(page)).toEqual([]);
  const textA = await lineOf(page, 'A');
  await dragBox(
    page,
    { x: textA.x + 1, y: textA.y + 4 },
    { x: middle, y: (await lineOf(page, 'C')).y + 4 },
  );
  await expect.poll(() => selected(page)).toEqual([]);
  await waitForSaved(page);
});

test('the box picks the deepest block it touches, and blocks in different columns', async () => {
  const page = await openPage(
    profileWith([
      { text: 'Trên' },
      { text: 'Gập', type: 'toggleListItem', children: plain('Con một', 'Con hai') },
      { text: '', columns: [plain('Trái một', 'Trái hai'), plain('Phải một')] },
      { text: 'Dưới' },
    ]),
  );
  await blockWith(page, 'Gập').locator('.bn-toggle-button').first().click();
  await expect(blockWith(page, 'Con hai')).toBeVisible();
  const left = await margin(page, 'left');
  const [child2, toggle, child1] = [
    await lineOf(page, 'Con hai'),
    await lineOf(page, 'Gập'),
    await lineOf(page, 'Con một'),
  ];

  // Only a child's line: the child alone.
  await dragBox(page, { x: left, y: child2.y + 2 }, { x: child2.x + 30, y: child2.y + 8 });
  await expect.poll(() => selected(page)).toEqual(['Con hai']);
  // The toggle's line and a child: the toggle, which carries its children.
  await dragBox(page, { x: left, y: toggle.y + 2 }, { x: child1.x + 30, y: child1.y + 8 });
  await expect.poll(() => selected(page)).toEqual(['Gập']);

  // Across both columns: the blocks in each, not the column list.
  const [l1, r1] = [await lineOf(page, 'Trái một'), await lineOf(page, 'Phải một')];
  await dragBox(page, { x: left, y: l1.y + 2 }, { x: r1.x + 20, y: r1.y + 8 });
  await expect.poll(() => selected(page)).toEqual(['Trái một', 'Phải một']);
  // Then a drag in the gap between the columns starts a box too (not a resize).
  const l2 = await lineOf(page, 'Trái hai');
  const gap = (l1.x + l1.width + r1.x) / 2;
  await dragBox(page, { x: gap, y: l2.y + l2.height + 4 }, { x: l1.x + 10, y: l2.y + 4 });
  await expect.poll(() => selected(page)).toEqual(['Trái hai']);
});

test('Shift while dragging flips the blocks the box covers, and moving back restores them', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D', 'E')));
  const left = await margin(page, 'left');
  const editor = (await page.locator('[data-role="main"] .bn-editor').boundingBox())!;
  const middle = editor.x + editor.width / 2;
  const line = async (t: string) => lineOf(page, t);
  await dragBox(
    page,
    { x: left, y: (await line('A')).y - 2 },
    { x: middle, y: (await line('D')).y + 4 },
  );
  await expect.poll(() => selected(page)).toEqual(['A', 'B', 'C', 'D']);

  // Shift: B, C and D leave and E joins, while the box covers them.
  await page.keyboard.down('Shift');
  await page.mouse.move(left, (await line('B')).y + 2);
  await page.mouse.down();
  await page.mouse.move(middle, (await line('E')).y + 4, { steps: 10 });
  await expect.poll(() => selected(page)).toEqual(['A', 'E']);
  // Back to B alone: C, D and E are as they were when the drag started.
  await page.mouse.move(middle, (await line('B')).y + 6, { steps: 8 });
  await expect.poll(() => selected(page)).toEqual(['A', 'C', 'D']);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect.poll(() => selected(page)).toEqual(['A', 'C', 'D']);
});

test('Shift+click extends, Alt+Shift+click toggles, on the text or the handle', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D', 'E')));
  await clickHandle(page, 'A');
  await page.keyboard.press('Escape');
  await blockWith(page, 'C')
    .locator('.bn-inline-content')
    .click({ modifiers: ['Shift'] });
  await expect.poll(() => selected(page)).toEqual(['A', 'B', 'C']);
  await pick(page, 'B');
  await expect.poll(() => selected(page)).toEqual(['A', 'C']);
  await pick(page, 'E');
  await expect.poll(() => selected(page)).toEqual(['A', 'C', 'E']);
  // On the handle: no menu opens.
  await clickHandle(page, 'C', ['Alt', 'Shift']);
  await expect.poll(() => selected(page)).toEqual(['A', 'E']);
  await expect(page.getByTestId('block-duplicate')).toBeHidden();
  await clickHandle(page, 'B', ['Shift']);
  await expect.poll(() => selected(page)).toEqual(['A', 'B']);
  // Alt+Shift+click while editing starts a selection.
  await blockWith(page, 'D').locator('.bn-inline-content').click();
  await expect.poll(() => selected(page)).toEqual([]);
  await pick(page, 'D');
  await expect.poll(() => selected(page)).toEqual(['D']);
});

test('keys act on a selection that skips blocks, each as one undo step', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D', 'E')));
  await pick(page, 'B', 'D');
  await expect.poll(() => selected(page)).toEqual(['B', 'D']);

  await page.keyboard.press('Delete');
  expect(await layout(page)).toEqual(['A', 'C', 'E']);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);
  await endUndoStep(page);

  await selectOnly(page, 'B', 'D');
  await page.keyboard.press('Control+d');
  await expect.poll(() => layout(page)).toEqual(['A', 'B', 'B', 'C', 'D', 'D', 'E']);
  await expect.poll(() => selected(page)).toEqual(['B', 'D']);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);
  await endUndoStep(page);

  await selectOnly(page, 'B', 'D');
  await page.keyboard.press('Tab');
  expect(await layout(page)).toEqual(['A {B}', 'C {D}', 'E']);
  await expect.poll(() => selected(page)).toEqual(['B', 'D']);
  await page.keyboard.press('Shift+Tab');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);
  await endUndoStep(page);

  await page.keyboard.press('Control+Shift+ArrowUp');
  expect(await layout(page)).toEqual(['B', 'A', 'D', 'C', 'E']);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);

  // Copy and paste: the copies, in document order, after the last selected block.
  await selectOnly(page, 'B', 'D');
  await page.keyboard.press('Control+c');
  await clickHandle(page, 'E');
  await page.keyboard.press('Escape');
  await expect.poll(() => selected(page)).toEqual(['E']);
  await page.keyboard.press('Control+v');
  await expect.poll(() => layout(page)).toEqual(['A', 'B', 'C', 'D', 'E', 'B', 'D']);
  await waitForSaved(page);
});

test('the block menu acts on the whole selection, opened by a handle or Ctrl+/', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D')));
  await pick(page, 'A', 'C');

  // A selected block's handle keeps the selection: Turn into changes both.
  await clickHandle(page, 'C');
  await expect.poll(() => selected(page)).toEqual(['A', 'C']);
  await page.getByTestId('turn-into').hover();
  await page.getByTestId('turn-into-heading2').click();
  await expect(page.locator('[data-role="main"] h2')).toHaveText(['A', 'C']);
  await page.keyboard.press('Escape');

  // Ctrl+/ opens the same menu from the keyboard; Colors applies to both.
  await selectOnly(page, 'A', 'C');
  await page.keyboard.press('Control+/');
  await expect(page.getByTestId('block-colors')).toBeVisible();
  await page.getByTestId('block-colors').hover();
  await page.getByTestId('background-color-red').click();
  const colors = await page
    .locator('[data-role="main"] .bn-block-outer > .bn-block')
    .evaluateAll((blocks) => blocks.map((b) => b.getAttribute('data-background-color') ?? ''));
  expect(colors).toEqual(['red', '', 'red', '']);
  await page.keyboard.press('Escape');

  // Duplicate and Delete in the menu.
  await selectOnly(page, 'A', 'C');
  await clickHandle(page, 'A');
  await page.getByTestId('block-duplicate').click();
  await expect.poll(() => layout(page)).toEqual(['A', 'A', 'B', 'C', 'C', 'D']);
  await page.keyboard.press('Escape');
  await selectOnly(page, 'B', 'D');
  await clickHandle(page, 'D');
  await page.getByTestId('block-delete').click();
  expect(await layout(page)).toEqual(['A', 'A', 'C', 'C']);
  await waitForSaved(page);
});

test('dragging a selected handle moves the whole selection; Move to sends it to a page', async () => {
  const page = await openPage(profileWith(plain('A', 'B', 'C', 'D', 'E')));
  await pick(page, 'A', 'C');

  // Drag C's handle below E: A and C land there in order, in one undo step.
  const handle = await showHandle(page, 'C');
  const e = await lineOf(page, 'E');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const editor = (await page.locator('[data-role="main"] .bn-editor').boundingBox())!;
  await page.mouse.move(editor.x + editor.width / 2, e.y + e.height - 2, { steps: 14 });
  await page.mouse.up();
  expect(await layout(page)).toEqual(['B', 'D', 'E', 'A', 'C']);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);
  await endUndoStep(page);

  // Dropped at a block's edge, the whole selection makes a column beside it.
  await selectOnly(page, 'A', 'C');
  const again = await showHandle(page, 'C');
  const target = await lineOf(page, 'E');
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 10, target.y + target.height / 2, { steps: 14 });
  await page.mouse.up();
  expect(await layout(page)).toEqual(['B', 'D', '[A, C | E]']);
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['A', 'B', 'C', 'D', 'E']);
  await endUndoStep(page);

  // Move to: both go to the end of "Đích", in order.
  await selectOnly(page, 'B', 'D');
  await clickHandle(page, 'D');
  await page.getByTestId('block-move-to').click();
  await page.getByTestId('page-picker-input').fill('Đích');
  await page.getByTestId('page-picker-option').filter({ hasText: 'Đích' }).first().click();
  await expect(
    page.getByTestId('notice').filter({ hasText: 'Moved 2 blocks to Đích.' }),
  ).toBeVisible();
  expect(await layout(page)).toEqual(['A', 'C', 'E']);
  await sidebarRow(page, 'Đích').click();
  await expectMainPage(page, 'Đích');
  await expect.poll(() => layout(page)).toEqual(['B', 'D']);
});

test('neighbouring code blocks stay apart, and selected ones are tinted one by one', async () => {
  const page = await openPage(
    profileWith([
      { text: 'Trên' },
      { text: 'key = 1', type: 'codeBlock', props: { language: 'python' } },
      { text: 'data = {}', type: 'codeBlock', props: { language: 'python' } },
      { text: 'Dưới' },
    ]),
  );
  const boxes = await page
    .locator('[data-role="main"] .bn-block-content[data-content-type="codeBlock"]')
    .evaluateAll((codes) => codes.map((c) => c.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes).toHaveLength(2);
  expect(boxes[1]!.top - boxes[0]!.bottom).toBeGreaterThan(7.5);

  const left = await margin(page, 'left');
  await dragBox(
    page,
    { x: left, y: boxes[0]!.top + 4 },
    { x: boxes[1]!.left + 40, y: boxes[1]!.top + 10 },
  );
  await expect.poll(() => selected(page)).toEqual(['key = 1', 'data = {}']);
  const tints = await page
    .getByTestId('selection-tint')
    .evaluateAll((ts) => ts.map((t) => t.getBoundingClientRect().toJSON() as DOMRect));
  expect(tints).toHaveLength(2);
  // Each tint covers its code block (whose own background would hide one drawn behind it).
  expect(tints[0]!.top).toBeLessThanOrEqual(boxes[0]!.top + 1);
  expect(tints[1]!.top - tints[0]!.bottom).toBeGreaterThan(3.5);
});

test('the wheel scrolls the page while blocks are dragged; Escape cancels a drag', async () => {
  const texts = Array.from({ length: 60 }, (_, i) => `Dòng ${i + 1}`);
  const page = await openPage(profileWith(plain(...texts)));
  const view = page.getByTestId('main-view');
  const scrollTop = () => view.evaluate((v) => v.scrollTop);

  // Escape during a drag puts nothing anywhere.
  let handle = await showHandle(page, 'Dòng 1');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const third = await lineOf(page, 'Dòng 3');
  await page.mouse.move(third.x + 60, third.y + third.height - 2, { steps: 8 });
  await expect(page.getByTestId('drop-indicator')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByTestId('drag-preview')).toHaveCount(0);
  expect((await layout(page)).slice(0, 3)).toEqual(['Dòng 1', 'Dòng 2', 'Dòng 3']);

  // Holding the drag, the wheel scrolls; the block then lands far below.
  handle = await showHandle(page, 'Dòng 1');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const area = (await view.boundingBox())!;
  const middleY = area.y + area.height / 2;
  await page.mouse.move(third.x + 60, middleY, { steps: 8 });
  await expect(page.getByTestId('drag-preview')).toBeVisible();
  const before = await scrollTop();
  await page.mouse.wheel(0, 1200);
  await expect.poll(scrollTop).toBeGreaterThan(before + 600);
  const target = await lineOf(page, 'Dòng 45');
  expect(target.y).toBeGreaterThan(area.y);
  expect(target.y).toBeLessThan(area.y + area.height);
  await page.mouse.move(target.x + 60, target.y + target.height - 2, { steps: 6 });
  await page.mouse.up();
  const after = await layout(page);
  expect(after.indexOf('Dòng 1')).toBe(after.indexOf('Dòng 45') + 1);
  expect(after[0]).toBe('Dòng 2');
  await expect.poll(() => selected(page)).toEqual(['Dòng 1']);
  // One undo step puts it back.
  await page.keyboard.press('Control+z');
  expect((await layout(page))[0]).toBe('Dòng 1');
});
