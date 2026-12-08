// Pages and links (PLAN.md P3): the sidebar tree, trash, page blocks, mentions, backlinks and
// the side peek, through the built app.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { formatBlockLink } from '@mynote/model';
import { applyChanges } from '@mynote/store';
import { expect, test } from '@playwright/test';
import { fillPage } from '../helpers/fixtures';
import { launchApp } from './helpers/app';
import { endUndoStep, shownBlocks, waitForSaved, waitForWorkspace } from './helpers/editor';
import {
  addPage,
  expectMainPage,
  mainView,
  newPageFromSidebar,
  peekView,
  preparedProfile,
  sidebarMenu,
  sidebarRow,
  sidebarTree,
  typeAtEnd,
  workspaceId,
  writeClipboard,
} from './helpers/pages';

test('tree operations in the sidebar survive a restart', async () => {
  const first = await launchApp();
  const { page, userDataDir } = first;
  try {
    await waitForWorkspace(page);
    await newPageFromSidebar(page, 'Alpha');
    await newPageFromSidebar(page, 'Beta');
    await expectMainPage(page, 'Beta');

    // A subpage from the row's + button.
    const alpha = sidebarRow(page, 'Alpha');
    await alpha.hover();
    await alpha.getByRole('button', { name: 'Add a page inside' }).click();
    await page.getByTestId('sidebar-rename').fill('Alpha child');
    await page.getByTestId('sidebar-rename').press('Enter');

    // Drag Beta into the middle of Alpha: it moves inside, after Alpha child.
    await sidebarRow(page, 'Beta').dragTo(sidebarRow(page, 'Alpha'));
    await expect
      .poll(() => sidebarTree(page))
      .toEqual([
        { title: 'Getting started', depth: 0 },
        { title: 'Alpha', depth: 0 },
        { title: 'Alpha child', depth: 1 },
        { title: 'Beta', depth: 1 },
      ]);
    // The move offers Undo.
    await expect(page.getByTestId('notice').filter({ hasText: 'Page moved.' })).toBeVisible();

    // Dropping a page inside its own subpage is refused (A15) and changes nothing.
    await sidebarRow(page, 'Alpha').dragTo(sidebarRow(page, 'Alpha child'));
    await expect(page.getByTestId('notice').filter({ hasText: 'inside itself' })).toBeVisible();
    expect((await sidebarTree(page)).map((e) => e.title)).toEqual([
      'Getting started',
      'Alpha',
      'Alpha child',
      'Beta',
    ]);

    await sidebarMenu(page, 'Alpha child', 'Duplicate');
    await expect(sidebarRow(page, 'Alpha child (1)')).toBeVisible();
    await sidebarMenu(page, 'Beta', 'Move up');
    await expect
      .poll(async () => (await sidebarTree(page)).map((e) => e.title))
      .toEqual(['Getting started', 'Alpha', 'Alpha child', 'Beta', 'Alpha child (1)']);
    await sidebarMenu(page, 'Alpha child (1)', 'Move to trash');
    await expect(sidebarRow(page, 'Alpha child (1)')).toHaveCount(0);

    // Rename from the menu.
    await sidebarMenu(page, 'Getting started', 'Rename');
    await page.getByTestId('sidebar-rename').fill('Home');
    await page.getByTestId('sidebar-rename').press('Enter');
    await expect(sidebarRow(page, 'Home')).toBeVisible();
  } finally {
    await first.app.close();
  }

  const second = await launchApp({ userDataDir });
  try {
    await waitForWorkspace(second.page);
    await expect
      .poll(() => sidebarTree(second.page))
      .toEqual([
        { title: 'Home', depth: 0 },
        { title: 'Alpha', depth: 0 },
        { title: 'Alpha child', depth: 1 },
        { title: 'Beta', depth: 1 },
      ]);
    await second.page.getByTestId('open-trash').click();
    const trash = second.page.getByTestId('trash');
    await expect(trash.getByTestId('trash-item')).toHaveCount(1);
    await expect(trash.getByTestId('trash-item')).toContainText('Alpha child (1)');
    await trash.getByTestId('trash-restore').click();
    await expect(trash.getByTestId('trash-item')).toHaveCount(0);
    await trash.getByRole('button', { name: 'Close' }).click();
    await expect(sidebarRow(second.page, 'Alpha child (1)')).toBeVisible();
  } finally {
    await second.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('A13: links follow renames and moves; trash and restore keep IDs', async () => {
  let targetId = '';
  let blockId = '';
  const profile = preparedProfile((ws, start) => {
    targetId = addPage(ws, ws.rootId, 'Target');
    blockId = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: targetId,
      changes: [
        {
          op: 'upsert',
          id: blockId,
          type: 'paragraph',
          parentId: targetId,
          sortKey: 'a0',
          content: [{ type: 'text', text: 'Important block', styles: {} }],
          props: {},
        },
      ],
    });
    void start;
  });
  const launched = await launchApp({ userDataDir: profile });
  const { app, page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    const ws = await workspaceId(page);

    // Pasting links to this workspace inserts mentions with the current labels.
    await writeClipboard(app, formatBlockLink(ws, blockId));
    await typeAtEnd(mainView(page), 'See ');
    await page.keyboard.press('Control+V');
    await page.keyboard.type('and ');
    await writeClipboard(app, formatBlockLink(ws, targetId));
    await page.keyboard.press('Control+V');
    const blockMention = mainView(page).locator(
      `[data-testid="mention"][data-target-id="${blockId}"]`,
    );
    const pageMention = mainView(page).locator(
      `[data-testid="mention"][data-target-id="${targetId}"]`,
    );
    await expect(blockMention).toContainText('Important block');
    await expect(pageMention).toContainText('Target');
    await waitForSaved(page);

    // A rename shows up in the mention.
    await sidebarMenu(page, 'Target', 'Rename');
    await page.getByTestId('sidebar-rename').fill('Renamed target');
    await page.getByTestId('sidebar-rename').press('Enter');
    await expect(pageMention).toContainText('Renamed target');

    // Moving the page into the open page puts its page block there (a patch, §8.5).
    await sidebarRow(page, 'Renamed target').dragTo(sidebarRow(page, 'Getting started'));
    const pageBlock = mainView(page).locator(
      `[data-testid="page-block"][data-page-id="${targetId}"]`,
    );
    await expect(pageBlock).toContainText('Renamed target');

    // The block mention opens the target page and reveals the block.
    await blockMention.click();
    await expectMainPage(page, 'Renamed target');
    await expect(mainView(page).locator(`.bn-block-outer[data-id="${blockId}"]`)).toBeVisible();
    await expect(page.getByTestId('view-bar').getByTestId('breadcrumb')).toContainText(
      'Getting started',
    );
    // "Linked from" lists the page that mentions it.
    await expect(mainView(page).getByTestId('backlink')).toHaveCount(1);
    await expect(mainView(page).getByTestId('backlinks')).toContainText('Getting started');
    // The view bar counts the places that link here.
    await expect(page.getByTestId('backlink-count')).toHaveText('1');
    // "Linked from" folds away; the count opens it again.
    await mainView(page).getByTestId('backlinks-toggle').click();
    await expect(mainView(page).getByTestId('backlinks')).toHaveAttribute('data-open', 'false');
    await page.getByTestId('backlink-count').click();
    await expect(mainView(page).getByTestId('backlinks')).toHaveAttribute('data-open', 'true');

    // Trash: back on the first page the mentions are struck through and the page block is gone.
    await sidebarMenu(page, 'Renamed target', 'Move to trash');
    await expect(mainView(page).getByTestId('page-gone')).toHaveAttribute('data-reason', 'trash');
    await page.getByTestId('history-back').click();
    await expectMainPage(page, 'Getting started');
    await expect(pageMention).toHaveAttribute('data-state', 'trash');
    await expect(blockMention).toHaveAttribute('data-state', 'trash');
    await expect(pageBlock).toHaveCount(0);

    // Restore from the trash: same IDs, the page block comes back where it was.
    await page.getByTestId('open-trash').click();
    await page.getByTestId('trash-restore').click();
    await page.getByTestId('trash').getByRole('button', { name: 'Close' }).click();
    await expect(pageBlock).toBeVisible();
    await expect(pageMention).toHaveAttribute('data-state', 'live');
    await expect(blockMention).toHaveAttribute('data-state', 'live');
    await waitForSaved(page);
  } finally {
    await app.close();
  }

  // After a restart the page block is still in its parent, and the links still resolve.
  const again = await launchApp({ userDataDir: profile });
  try {
    await waitForWorkspace(again.page);
    await expect(
      mainView(again.page).locator(`[data-testid="page-block"][data-page-id="${targetId}"]`),
    ).toContainText('Renamed target');
    await expect(
      mainView(again.page).locator(`[data-testid="mention"][data-target-id="${blockId}"]`),
    ).toHaveAttribute('data-state', 'live');
  } finally {
    await again.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('/page creates a subpage and opens it; Copy link to block and Turn into page', async () => {
  const launched = await launchApp();
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await typeAtEnd(mainView(page), 'Make me a page');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Nested line');
    await page.keyboard.press('Tab');
    await endUndoStep(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('/page');
    await page.keyboard.press('Enter');
    await expectMainPage(page, '');
    await mainView(page).getByTestId('page-title').fill('Made by slash');
    await waitForSaved(page);
    await page.getByTestId('history-back').click();
    await expectMainPage(page, 'Getting started');
    await expect(mainView(page).getByTestId('page-block')).toContainText('Made by slash');

    // Copy link to block from the block handle menu.
    const blocks = await shownBlocks(page);
    const target = blocks.find((b) => b.text === 'Make me a page')!;
    const outer = mainView(page).locator(`.bn-block-outer[data-id="${target.id}"]`).first();
    await outer.locator('.bn-inline-content').first().hover();
    await page.locator('.bn-side-menu [draggable="true"]').click();
    await page.getByRole('menuitem', { name: 'Copy link to block' }).click();
    await expect(page.getByTestId('notice').filter({ hasText: 'Link copied.' })).toBeVisible();
    // Pasting the copied link inserts a mention of the block (here, inside the block itself).
    await outer.locator('.bn-inline-content').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' ');
    await page.keyboard.press('Control+V');
    await expect(
      mainView(page).locator(`[data-testid="mention"][data-target-id="${target.id}"]`),
    ).toContainText('Make me a page');
    await waitForSaved(page);

    // Turn into page: same ID; the text becomes the title, the children its body.
    await outer.locator('.bn-inline-content').first().hover();
    await page.locator('.bn-side-menu [draggable="true"]').click();
    await page.getByTestId('turn-into').hover();
    await page.getByTestId('turn-into-page').click();
    const turned = mainView(page).locator(
      `[data-testid="page-block"][data-page-id="${target.id}"]`,
    );
    await expect(turned).toContainText('Make me a page');
    await turned.click();
    await expectMainPage(page, 'Make me a page');
    expect((await shownBlocks(page)).map((b) => b.text)).toEqual(['Nested line']);
  } finally {
    await launched.close();
  }
});

test('side peek has its own editor; closing it keeps the reading position', async () => {
  let longId = '';
  const profile = preparedProfile((ws, start) => {
    fillPage(ws, start, 400);
    longId = start;
    addPage(ws, start, 'Peeked');
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    const scroller = mainView(page);
    await scroller.evaluate((el) => (el.scrollTop = 1500));
    await page.waitForTimeout(300);

    // Shift+click in the sidebar opens the side peek.
    await sidebarRow(page, 'Getting started').getByTestId('sidebar-expand').click();
    await sidebarRow(page, 'Peeked')
      .getByTestId('sidebar-link')
      .click({ modifiers: ['Shift'] });
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Peeked');
    await typeAtEnd(peekView(page), 'typed in the peek');
    await waitForSaved(page);
    await page.getByTestId('peek-close').click();
    await expect(page.getByTestId('side-peek')).toHaveCount(0);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(1400);

    // Another page, then Back: the reading position comes back.
    await sidebarRow(page, 'Peeked').getByTestId('sidebar-link').click();
    await expectMainPage(page, 'Peeked');
    await expect(mainView(page).locator('.bn-editor')).toContainText('typed in the peek');
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(mainView(page)).toHaveAttribute('data-page-id', longId);
    await expect.poll(() => mainView(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(1400);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
