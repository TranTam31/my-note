// Search (PLAN.md P7, ARCHITECTURE.md §6.9): the dialog searches page titles and block text as you
// type with the Vietnamese rules, and a result opens its page at the block, highlighted.
import { randomUUID } from 'node:crypto';
import { keyBetween } from '@mynote/model';
import { applyChanges, createPage, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { fillPage } from '../helpers/fixtures';
import { launchApp } from './helpers/app';
import { waitForSaved, waitForWorkspace } from './helpers/editor';
import {
  expectMainPage,
  mainView,
  newPageFromSidebar,
  peekView,
  preparedProfile,
  sidebarMenu,
  tabTitles,
  typeAtEnd,
} from './helpers/pages';

const plain = (text: string) => [{ type: 'text' as const, text, styles: {} }];

interface Seeded {
  work: string;
  project: string;
  /** A paragraph inside a closed toggle, far down the project page. */
  deadline: string;
  shopping: string;
}

/**
 * Công việc / Dự án mới: 300 filler blocks, then a closed toggle holding the deadline.
 * Mua sắm: a paragraph that differs from the deadline's words only in accents.
 */
function seed(ws: Workspace): Seeded {
  const work = createPage(ws.db, { parentId: ws.rootId, title: 'Công việc' }).page.id;
  const project = createPage(ws.db, { parentId: work, title: 'Dự án mới' }).page.id;
  fillPage(ws, project, 300);
  const last = ws.sqlite
    .prepare<[string], { k: string }>('SELECT max(sort_key) AS k FROM blocks WHERE parent_id = ?')
    .get(project)!.k;
  const toggle = randomUUID();
  const deadline = randomUUID();
  applyChanges(ws.db, {
    batchId: randomUUID(),
    rootId: project,
    changes: [
      {
        op: 'upsert',
        id: toggle,
        type: 'toggleListItem',
        parentId: project,
        sortKey: keyBetween(last, null),
        content: plain('Chi tiết'),
        props: {},
      },
      {
        op: 'upsert',
        id: deadline,
        type: 'paragraph',
        parentId: toggle,
        sortKey: 'a0',
        content: plain('Hạn chót bàn giao là thứ Sáu'),
        props: {},
      },
    ],
  });
  const shopping = createPage(ws.db, { parentId: ws.rootId, title: 'Mua sắm' }).page.id;
  const item = randomUUID();
  applyChanges(ws.db, {
    batchId: randomUUID(),
    rootId: shopping,
    changes: [
      {
        op: 'upsert',
        id: item,
        type: 'paragraph',
        parentId: shopping,
        sortKey: 'a0',
        content: plain('Mua bán ghế cũ'),
        props: {},
      },
    ],
  });
  return { work, project, deadline, shopping: item };
}

function results(page: Page) {
  return page.getByTestId('search-result');
}

/** Types a query and waits until the list shows its results. */
async function searchFor(page: Page, query: string): Promise<void> {
  const input = page.getByTestId('search-input');
  await input.fill(query);
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', query);
}

const resultIds = (page: Page) =>
  results(page).evaluateAll((items) => items.map((item) => item.getAttribute('data-block-id')));

test('the search dialog finds Vietnamese text with or without accents and opens the block', async () => {
  let seeded!: Seeded;
  const profile = preparedProfile((ws) => {
    seeded = seed(ws);
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');

    // Ctrl+P opens the dialog; with nothing typed it lists pages.
    await mainView(page).locator('.bn-editor .bn-inline-content').first().click();
    await page.keyboard.press('Control+p');
    await expect(page.getByTestId('search-dialog')).toBeVisible();
    await expect(page.getByTestId('search-input')).toBeFocused();
    await expect(results(page).filter({ hasText: 'Dự án mới' })).toHaveCount(1);

    // Without accents: any accents match; the matched words are highlighted.
    await searchFor(page, 'han chot ban');
    expect(await resultIds(page)).toEqual([seeded.deadline]);
    const hit = results(page).first();
    await expect(hit).toHaveAttribute('data-kind', 'block');
    await expect(hit.locator('mark')).toHaveText(['Hạn', 'chót', 'bàn']);
    await expect(hit).toContainText('Công việc / 📄 Dự án mới');

    // With accents: exactly those accents. "bán" is the shopping line, not "bàn" in the deadline.
    await searchFor(page, 'bán');
    expect(await resultIds(page)).toEqual([seeded.shopping]);
    await searchFor(page, 'bàn giao');
    expect(await resultIds(page)).toEqual([seeded.deadline]);
    await searchFor(page, 'ban');
    expect(new Set(await resultIds(page))).toEqual(new Set([seeded.deadline, seeded.shopping]));
    await expect(page.getByTestId('search-group')).toHaveText(['Blocks']);

    // Page titles come first.
    await searchFor(page, 'du an');
    await expect(results(page).first()).toHaveAttribute('data-kind', 'page');
    await expect(results(page).first()).toContainText('Dự án mới');
    await expect(page.getByTestId('search-group').first()).toHaveText('Pages');
    await searchFor(page, 'không có gì như vậy');
    await expect(results(page)).toHaveCount(0);
    await expect(page.getByTestId('search-empty')).toHaveText(
      'No results for “không có gì như vậy”',
    );

    // Escape closes and gives the focus back to the editor.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('search-dialog')).toHaveCount(0);
    await expect(mainView(page).locator('.bn-editor')).toBeFocused();

    // Ctrl+K, arrows and Enter: the page opens at the block inside the closed toggle, highlighted.
    await page.keyboard.press('Control+k');
    await searchFor(page, 'giao thứ sáu');
    expect((await resultIds(page))[0]).toBe(seeded.deadline);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('search-dialog')).toHaveCount(0);
    await expectMainPage(page, 'Dự án mới');
    const block = mainView(page).locator(`.bn-block-outer[data-id="${seeded.deadline}"]`);
    await expect(block).toBeInViewport();
    // Highlighted for a moment, by a style rule ProseMirror leaves alone.
    const editor = mainView(page).locator('[data-role="main"]');
    await expect(editor).toHaveAttribute('data-revealed', seeded.deadline);
    await expect(block.locator(':scope > .bn-block')).toHaveCSS(
      'background-color',
      /^rgba?\((?!0, 0, 0, 0\))/,
    );
    await page.waitForTimeout(500);
    await expect(editor).toHaveAttribute('data-revealed', seeded.deadline);
    await expect(editor).not.toHaveAttribute('data-revealed', { timeout: 5_000 });

    // Shift+Enter opens in the side peek; a click on a page result opens the page.
    await page.getByTestId('open-search').click();
    await searchFor(page, 'mua');
    await expect(results(page).first()).toContainText('Mua sắm');
    await page.keyboard.press('Shift+Enter');
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Mua sắm');
    await page.keyboard.press('Control+p');
    await searchFor(page, 'cong viec');
    await results(page).first().click();
    await expectMainPage(page, 'Công việc');

    // Ctrl+T searches for what to open in a new tab, in front.
    await page.keyboard.press('Control+t');
    await expect(page.getByTestId('search-dialog')).toHaveAccessibleName('Open in new tab');
    await searchFor(page, 'hạn chót');
    await page.keyboard.press('Enter');
    await expectMainPage(page, 'Dự án mới');
    expect(await tabTitles(page)).toEqual(['Công việc', 'Dự án mới']);
    await expect(
      mainView(page).locator(`.bn-block-outer[data-id="${seeded.deadline}"]`),
    ).toBeInViewport();
  } finally {
    await launched.close();
  }
});

test('search follows edits and leaves out what is in the trash', async () => {
  const launched = await launchApp();
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    await typeAtEnd(mainView(page), ' Đặt lịch khám răng');
    await waitForSaved(page);
    // Text just saved is found.
    await page.keyboard.press('Control+p');
    await searchFor(page, 'kham rang');
    await expect(results(page)).toHaveCount(1);
    await page.keyboard.press('Escape');

    // A page in the trash is left out, and so is its text.
    await newPageFromSidebar(page, 'Nha sĩ');
    await expectMainPage(page, 'Nha sĩ');
    await typeAtEnd(mainView(page), 'Nhớ mang thẻ bảo hiểm');
    await waitForSaved(page);
    await page.keyboard.press('Control+p');
    await searchFor(page, 'bao hiem');
    await expect(results(page)).toHaveCount(1);
    await searchFor(page, 'nha si');
    await expect(results(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await sidebarMenu(page, 'Nha sĩ', 'Move to trash');
    await page.keyboard.press('Control+p');
    await searchFor(page, 'nha si');
    await expect(results(page)).toHaveCount(0);
    await searchFor(page, 'bảo hiểm');
    await expect(results(page)).toHaveCount(0);
    await searchFor(page, 'khám');
    await expect(results(page)).toHaveCount(1);
  } finally {
    await launched.close();
  }
});
