// Column layouts (PLAN.md P11.6–P11.7): columns side by side from the slash menu, a Notion paste,
// or a block dragged beside another; typing, undo, block selection, saving and a restart keep
// them; resizing, moving between columns with the keyboard and unwrapping change them.
import { randomUUID } from 'node:crypto';
import { applyChanges } from '@mynote/store';
import { NOTION_FORMATS } from '@mynote/import';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, pasteFormats, waitForSaved, waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/**
 * The main page's blocks: a block is its text (children in braces), a column list is
 * `[column | column]` and a column lists its blocks.
 */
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
      // The block's own text: the first inline content whose block is this one (a toggle's
      // sits inside its frame).
      const own = [...e.querySelectorAll('.bn-inline-content')].find(
        (c) => c.closest('.bn-block-outer') === e,
      );
      const text = own?.textContent ?? '';
      const inner = kids(e);
      return inner.length ? `${text} {${inner.map(describe).join(', ')}}` : text;
    };
    return kids(null).map(describe);
  });
}

const blockWith = (page: Page, text: string) =>
  page
    .locator('[data-role="main"] .bn-block-outer')
    .filter({ has: page.locator(`.bn-inline-content:text-is("${text}")`) })
    .last();

async function caretAtEnd(page: Page, text: string): Promise<void> {
  await blockWith(page, text).locator('.bn-inline-content').first().click();
  await page.keyboard.press('End');
}

/** Drags a block by its handle to the left or right edge of another block. */
async function dragBeside(page: Page, from: string, to: string, side: 'left' | 'right') {
  await blockWith(page, from).hover({ position: { x: 40, y: 8 } });
  const handle = (await page.locator('.bn-side-menu [draggable="true"]').boundingBox())!;
  const box = (await blockWith(page, to).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const x = side === 'left' ? box.x + 10 : box.x + box.width - 20;
  await page.mouse.move(x, box.y + box.height / 2, { steps: 14 });
  await page.mouse.up();
}

const columnWidths = (page: Page) =>
  page
    .locator('[data-role="main"] [data-testid="column"]')
    .evaluateAll((cs) => cs.map((c) => Math.round(c.getBoundingClientRect().width)));

/** A profile with a page "Cột" holding these paragraphs. */
function pageWith(texts: string[]): string {
  return preparedProfile((ws) => {
    const pageId = addPage(ws, ws.rootId, 'Cột');
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: texts.map((text, i) => ({
        op: 'upsert' as const,
        id: randomUUID(),
        type: 'paragraph',
        parentId: pageId,
        sortKey: `a${i}`,
        props: {},
        content: [{ type: 'text', text, styles: {} }],
      })),
    });
  });
}

async function openColumnsPage(profile: string): Promise<Page> {
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Cột').click();
  await expectMainPage(page, 'Cột');
  return page;
}

async function restart(): Promise<Page> {
  const profile = launched!.userDataDir;
  await launched!.app.close();
  return openColumnsPage(profile);
}

test('the slash menu makes columns; typing, undo and deleting stay valid and are kept', async () => {
  const page = await openColumnsPage(pageWith(['Đầu']));
  await caretAtEnd(page, 'Đầu');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/3 col');
  await expect(page.getByRole('option', { name: /3 columns/ })).toBeVisible();
  await page.keyboard.press('Enter');
  // The caret is in the first column; Enter makes a second block there.
  await page.keyboard.type('A1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A2');
  await endUndoStep(page);
  const columns = page.locator('[data-role="main"] [data-testid="column"]');
  await columns.nth(1).locator('.bn-inline-content').click();
  await page.keyboard.type('B');
  await endUndoStep(page);
  await columns.nth(2).locator('.bn-inline-content').click();
  await page.keyboard.type('C');
  await endUndoStep(page);
  expect(await layout(page)).toEqual(['Đầu', '[A1, A2 | B | C]']);

  // Side by side, on one row.
  const boxes = await columns.evaluateAll((cs) =>
    cs.map((c) => c.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width })),
  );
  expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x + boxes[0]!.w);
  expect(boxes[2]!.x).toBeGreaterThan(boxes[1]!.x + boxes[1]!.w);
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);

  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['Đầu', '[A1, A2 | B | ]']);
  await page.keyboard.press('Control+y');
  expect(await layout(page)).toEqual(['Đầu', '[A1, A2 | B | C]']);
  await waitForSaved(page);

  let again = await restart();
  expect(await layout(again)).toEqual(['Đầu', '[A1, A2 | B | C]']);

  // Deleting a column's only block removes the column; with one column left the list dissolves.
  await caretAtEnd(again, 'C');
  await again.keyboard.press('Escape');
  await again.keyboard.press('Delete');
  expect(await layout(again)).toEqual(['Đầu', '[A1, A2 | B]']);
  await caretAtEnd(again, 'B');
  await again.keyboard.press('Escape');
  await again.keyboard.press('Delete');
  expect(await layout(again)).toEqual(['Đầu', 'A1', 'A2']);
  await waitForSaved(again);
  again = await restart();
  expect(await layout(again)).toEqual(['Đầu', 'A1', 'A2']);
});

test('dragging a block beside another makes columns; resizing, moving and unwrapping', async () => {
  const page = await openColumnsPage(pageWith(['Một', 'Hai', 'Ba']));
  await dragBeside(page, 'Ba', 'Một', 'right');
  await expect.poll(() => layout(page)).toEqual(['[Một | Ba]', 'Hai']);
  await endUndoStep(page);
  // Beside a block in a column: a new column on that side.
  await dragBeside(page, 'Hai', 'Một', 'left');
  await expect.poll(() => layout(page)).toEqual(['[Hai | Một | Ba]']);
  await endUndoStep(page);
  // Each drop is one undo step.
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['[Một | Ba]', 'Hai']);
  await page.keyboard.press('Control+y');
  expect(await layout(page)).toEqual(['[Hai | Một | Ba]']);

  // The handle before the second column moves the edge between the first two.
  const [first, second, third] = await columnWidths(page);
  expect(Math.abs(first! - second!)).toBeLessThan(3);
  const handle = page.getByTestId('column-resize').nth(1);
  await expect(page.getByTestId('column-resize').first()).toBeHidden();
  const at = (await handle.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + 10);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 - 80, at.y + 10, { steps: 8 });
  await page.mouse.up();
  const resized = await columnWidths(page);
  expect(resized[0]).toBeLessThan(first! - 60);
  expect(resized[1]).toBeGreaterThan(second! + 60);
  expect(Math.abs(resized[2]! - third!)).toBeLessThan(3);
  await waitForSaved(page);

  // Ctrl+Shift+→ on a selected block moves it to the next column, at the same place.
  await caretAtEnd(page, 'Một');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+ArrowRight');
  expect(await layout(page)).toEqual(['[Hai | Một, Ba]']);
  await endUndoStep(page);
  await page.keyboard.press('Control+Shift+ArrowLeft');
  expect(await layout(page)).toEqual(['[Một, Hai | Ba]']);
  await endUndoStep(page);
  // Undo in block mode: both moves go back.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await layout(page)).toEqual(['[Hai | Một | Ba]']);
  await waitForSaved(page);

  // Widths and layout survive a restart.
  const again = await restart();
  expect(await layout(again)).toEqual(['[Hai | Một | Ba]']);
  const kept = await columnWidths(again);
  resized.forEach((w, i) => expect(Math.abs(kept[i]! - w)).toBeLessThan(3));

  // Unwrap columns, from the handle menu of a block in a column: the blocks stay, in order.
  await blockWith(again, 'Một').hover({ position: { x: 40, y: 8 } });
  await again.locator('.bn-side-menu [draggable="true"]').click();
  await again.getByTestId('block-unwrap-columns').click();
  expect(await layout(again)).toEqual(['Hai', 'Một', 'Ba']);
  await again.keyboard.press('Control+z');
  expect(await layout(again)).toEqual(['[Hai | Một | Ba]']);
});

test('dragging beside a block inside a toggle makes columns inside the toggle', async () => {
  const profile = preparedProfile((ws) => {
    const pageId = addPage(ws, ws.rootId, 'Cột');
    const toggle = randomUUID();
    const text = (t: string) => [{ type: 'text', text: t, styles: {} }];
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: toggle,
          type: 'toggleListItem',
          parentId: pageId,
          sortKey: 'a0',
          props: { open: true },
          content: text('Mở ra'),
        },
        ...['Con 1', 'Con 2'].map((t, i) => ({
          op: 'upsert' as const,
          id: randomUUID(),
          type: 'paragraph',
          parentId: toggle,
          sortKey: `a${i}`,
          props: {},
          content: text(t),
        })),
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'paragraph',
          parentId: pageId,
          sortKey: 'a1',
          props: {},
          content: text('Ngoài'),
        },
      ],
    });
  });
  const page = await openColumnsPage(profile);
  expect(await layout(page)).toEqual(['Mở ra {Con 1, Con 2}', 'Ngoài']);
  // A child beside its sibling: columns inside the toggle, not around it.
  await dragBeside(page, 'Con 2', 'Con 1', 'right');
  await expect.poll(() => layout(page)).toEqual(['Mở ra {[Con 1 | Con 2]}', 'Ngoài']);
  await endUndoStep(page);
  // A block from outside, beside a block in those columns: a third column there.
  await dragBeside(page, 'Ngoài', 'Con 2', 'right');
  await expect.poll(() => layout(page)).toEqual(['Mở ra {[Con 1 | Con 2 | Ngoài]}']);
  await waitForSaved(page);
  const again = await restart();
  expect(await layout(again)).toEqual(['Mở ra {[Con 1 | Con 2 | Ngoài]}']);
});

test('columns copy and paste as columns, pasted from Notion too; Shift+↑ selects the list', async () => {
  const page = await openColumnsPage(pageWith(['Một', 'Hai', 'Cuối']));
  await dragBeside(page, 'Hai', 'Một', 'right');
  await expect.poll(() => layout(page)).toEqual(['[Một | Hai]', 'Cuối']);

  // Shift+↑ past a column's first block selects the whole column list; copy, then paste it.
  await caretAtEnd(page, 'Một');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowUp');
  const listId = await page
    .locator('[data-role="main"] [data-node-type="columnList"]')
    .getAttribute('data-id');
  await expect(page.locator('[data-role="main"]')).toHaveAttribute('data-block-selection', listId!);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Escape');
  await caretAtEnd(page, 'Cuối');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+v');
  await expect.poll(() => layout(page)).toEqual(['[Một | Hai]', 'Cuối', '[Một | Hai]']);
  const ids = await page
    .locator('[data-role="main"] [data-node-type="columnList"]')
    .evaluateAll((ls) => ls.map((l) => l.getAttribute('data-id')));
  expect(new Set(ids).size).toBe(2);

  // A Notion column list pastes as columns with its widths.
  const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
  const text = (n: number, title: string) => ({
    value: { id: id(n), type: 'text', properties: { title: [[title]] } },
  });
  const records = {
    [id(1)]: { value: { id: id(1), type: 'column_list', content: [id(2), id(3)] } },
    [id(2)]: {
      value: { id: id(2), type: 'column', format: { column_ratio: 0.25 }, content: [id(4)] },
    },
    [id(3)]: {
      value: { id: id(3), type: 'column', format: { column_ratio: 0.75 }, content: [id(5)] },
    },
    [id(4)]: text(4, 'Notion hẹp'),
    [id(5)]: text(5, 'Notion rộng'),
  };
  await caretAtEnd(page, 'Cuối');
  await page.keyboard.press('Enter');
  await pasteFormats(page, {
    [NOTION_FORMATS.blocks]: JSON.stringify({
      blocks: [{ blockId: id(1), blockSubtree: { block: records } }],
    }),
  });
  await expect
    .poll(() => layout(page))
    .toEqual(['[Một | Hai]', 'Cuối', '[Notion hẹp | Notion rộng]', '[Một | Hai]']);
  const widths = await page
    .locator('[data-role="main"] [data-node-type="columnList"]')
    .nth(1)
    .locator('[data-testid="column"]')
    .evaluateAll((cs) => cs.map((c) => c.getBoundingClientRect().width));
  expect(widths[1]! / widths[0]!).toBeGreaterThan(2.5);
  await waitForSaved(page);
  const again = await restart();
  expect(await layout(again)).toEqual([
    '[Một | Hai]',
    'Cuối',
    '[Notion hẹp | Notion rộng]',
    '[Một | Hai]',
  ]);
});
