// Tabs and deep links (PLAN.md P3.8, P3.9): A18, a link from a second process, and links to
// another workspace.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { formatBlockLink } from '@mynote/model';
import { applyChanges } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { fillPage } from '../helpers/fixtures';
import { desktopDir, launchApp, mainEntry } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import {
  addPage,
  expectMainPage,
  mainView,
  peekView,
  preparedProfile,
  sidebarMenu,
  sidebarRow,
  tabTitles,
  typeAtEnd,
  workspaceId,
} from './helpers/pages';

const activeTitle = (page: Page) =>
  page.locator('[data-testid="tab"][aria-selected="true"]').getAttribute('title');

test('A18: tabs come back after a restart with their views, history and edits', async () => {
  let alphaId = '';
  const profile = preparedProfile((ws) => {
    alphaId = addPage(ws, ws.rootId, 'Alpha');
    fillPage(ws, alphaId, 400);
    addPage(ws, ws.rootId, 'Beta');
    addPage(ws, ws.rootId, 'Gamma');
  });
  const first = await launchApp({ userDataDir: profile });
  let page = first.page;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');

    // Tab 1: Getting started, with history: Gamma, then Back (Gamma stays as Forward).
    await typeAtEnd(mainView(page), 'one');
    await sidebarRow(page, 'Gamma').getByTestId('sidebar-link').click();
    await expectMainPage(page, 'Gamma');
    await page.keyboard.press('Alt+ArrowLeft');
    await expectMainPage(page, 'Getting started');

    // Tab 2 opens behind (Ctrl+click), tab 3 in front (Ctrl+Shift+click).
    await sidebarRow(page, 'Alpha')
      .getByTestId('sidebar-link')
      .click({ modifiers: ['Control'] });
    await expect(page.getByTestId('tab')).toHaveCount(2);
    expect(await activeTitle(page)).toBe('Getting started');
    await sidebarRow(page, 'Beta')
      .getByTestId('sidebar-link')
      .click({ modifiers: ['Control', 'Shift'] });
    await expectMainPage(page, 'Beta');
    expect(await tabTitles(page)).toEqual(['Getting started', 'Beta', 'Alpha']);

    // Tab 2 (Beta) gets a side peek; type in both editors.
    await typeAtEnd(mainView(page), 'three');
    await sidebarRow(page, 'Gamma')
      .getByTestId('sidebar-link')
      .click({ modifiers: ['Shift'] });
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Gamma');
    await typeAtEnd(peekView(page), 'peek text');

    // Ctrl+Tab to tab 3 (Alpha): type at the top, then scroll down.
    await page.keyboard.press('Control+Tab');
    await expectMainPage(page, 'Alpha');
    await mainView(page).locator('.bn-editor .bn-inline-content').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' two');
    await mainView(page).evaluate((el) => (el.scrollTop = 1800));
    await page.waitForTimeout(400);
    await page.keyboard.press('Control+1');
    await expectMainPage(page, 'Getting started');
  } finally {
    await first.app.close();
  }

  const second = await launchApp({ userDataDir: profile });
  page = second.page;
  try {
    await waitForWorkspace(page);
    expect(await tabTitles(page)).toEqual(['Getting started', 'Beta', 'Alpha']);
    expect(await activeTitle(page)).toBe('Getting started');
    await expect(mainView(page).locator('.bn-editor')).toContainText('one');
    // Forward history survived.
    await expect(page.getByTestId('history-forward')).toBeEnabled();
    await page.getByTestId('history-forward').click();
    await expectMainPage(page, 'Gamma');
    await page.getByTestId('history-back').click();

    // Tab 2: Beta with its side peek, both edits kept.
    await page.keyboard.press('Control+2');
    await expectMainPage(page, 'Beta');
    await expect(mainView(page).locator('.bn-editor')).toContainText('three');
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Gamma');
    await expect(peekView(page).locator('.bn-editor')).toContainText('peek text');

    // Tab 3: Alpha at its reading position, with the edit.
    await page.keyboard.press('Control+9');
    await expectMainPage(page, 'Alpha');
    await expect(mainView(page).locator('.bn-editor')).toContainText(' two');
    await expect.poll(() => mainView(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(1700);

    // Trashing a page open in an inactive tab: that tab shows the notice when opened.
    await sidebarMenu(page, 'Getting started', 'Move to trash');
    await page.keyboard.press('Control+1');
    await expect(mainView(page).getByTestId('page-gone')).toHaveAttribute('data-reason', 'trash');
    await mainView(page).getByRole('button', { name: 'Restore' }).click();
    await expectMainPage(page, 'Getting started');
    await expect(mainView(page).locator('.bn-editor')).toContainText('one');

    // Ctrl+W closes a tab; Ctrl+Shift+T brings it back.
    await page.keyboard.press('Control+w');
    await expect(page.getByTestId('tab')).toHaveCount(2);
    await page.keyboard.press('Control+Shift+T');
    await expect(page.getByTestId('tab')).toHaveCount(3);
    await expectMainPage(page, 'Getting started');
  } finally {
    await second.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('the tab menu duplicates, closes others or those to the right, and reopens', async () => {
  const profile = preparedProfile((ws) => {
    for (const title of ['Alpha', 'Beta', 'Gamma']) addPage(ws, ws.rootId, title);
  });
  const { page, close } = await launchApp({ userDataDir: profile });
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    for (const title of ['Alpha', 'Beta', 'Gamma']) {
      await sidebarRow(page, title)
        .getByTestId('sidebar-link')
        .click({ modifiers: ['Control', 'Shift'] });
      await expectMainPage(page, title);
    }
    expect(await tabTitles(page)).toEqual(['Getting started', 'Alpha', 'Beta', 'Gamma']);
    const tab = (title: string) => page.locator(`[data-testid="tab"][title="${title}"]`).first();
    const menu = page.getByTestId('tab-menu');
    const openMenu = async (title: string) => {
      await tab(title).click({ button: 'right' });
      await expect(menu).toBeVisible();
    };

    // The last tab has nothing to its right.
    await openMenu('Gamma');
    await expect(menu.getByTestId('tab-menu-close-right')).toBeDisabled();
    await expect(menu.getByTestId('tab-menu-reopen')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    // Duplicate: a copy right after the tab, in front.
    await openMenu('Alpha');
    await menu.getByTestId('tab-menu-duplicate').click();
    await expect
      .poll(() => tabTitles(page))
      .toEqual(['Getting started', 'Alpha', 'Alpha', 'Beta', 'Gamma']);
    await expectMainPage(page, 'Alpha');

    // Close tabs to the right of Beta: Gamma goes; the active tab stays.
    await openMenu('Beta');
    await menu.getByTestId('tab-menu-close-right').click();
    await expect.poll(() => tabTitles(page)).toEqual(['Getting started', 'Alpha', 'Alpha', 'Beta']);
    await expectMainPage(page, 'Alpha');

    // Close other tabs from Beta: only Beta is left, and it becomes active.
    await openMenu('Beta');
    await menu.getByTestId('tab-menu-close-others').click();
    await expect.poll(() => tabTitles(page)).toEqual(['Beta']);
    await expectMainPage(page, 'Beta');

    // Close other tabs has nothing to close with one tab; Close tab still works.
    await openMenu('Beta');
    await expect(menu.getByTestId('tab-menu-close-others')).toBeDisabled();
    await expect(menu.getByTestId('tab-menu-close-right')).toBeDisabled();

    // Reopen closed tab brings back the last closed one (the rightmost of those closed).
    await menu.getByTestId('tab-menu-reopen').click();
    await expect.poll(() => tabTitles(page)).toEqual(['Beta', 'Alpha']);
    await expectMainPage(page, 'Alpha');

    // Close tab from the menu.
    await openMenu('Alpha');
    await menu.getByTestId('tab-menu-close').click();
    await expect.poll(() => tabTitles(page)).toEqual(['Beta']);
    await expectMainPage(page, 'Beta');
  } finally {
    await close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** Starts a second app process with a link; it hands the link over and quits (§9.1). */
function openFromSecondProcess(profile: string, link: string): Promise<number | null> {
  const electron = createRequire(join(desktopDir, 'package.json'))('electron') as string;
  const env: NodeJS.ProcessEnv = { ...process.env, MYNOTE_HIDDEN_WINDOW: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [mainEntry, `--user-data-dir=${profile}`, link], {
    cwd: desktopDir,
    env,
    stdio: 'ignore',
  });
  return new Promise((resolve) => child.on('exit', resolve));
}

test('deep links open a block from a second process and at launch; other workspaces are refused', async () => {
  let pageId = '';
  let blockId = '';
  const profile = preparedProfile((ws) => {
    pageId = addPage(ws, ws.rootId, 'Linked page');
    blockId = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: blockId,
          type: 'paragraph',
          parentId: pageId,
          sortKey: 'a0',
          content: [{ type: 'text', text: 'Deep linked block', styles: {} }],
          props: {},
        },
      ],
    });
  });
  const first = await launchApp({ userDataDir: profile });
  let ws: string;
  try {
    await waitForWorkspace(first.page);
    await expectMainPage(first.page, 'Getting started');
    ws = await workspaceId(first.page);

    expect(await openFromSecondProcess(profile, formatBlockLink(ws, blockId))).toBe(0);
    await expectMainPage(first.page, 'Linked page');
    await expect(
      mainView(first.page).locator(`.bn-block-outer[data-id="${blockId}"]`),
    ).toBeVisible();

    await openFromSecondProcess(profile, formatBlockLink(randomUUID(), blockId));
    await expect(
      first.page.getByTestId('notice').filter({ hasText: 'another workspace' }),
    ).toBeVisible();
    await expectMainPage(first.page, 'Linked page');
  } finally {
    await first.app.close();
  }

  // A link passed at launch waits until the window is ready.
  const second = await launchApp({ userDataDir: profile, args: [formatBlockLink(ws, blockId)] });
  try {
    await waitForWorkspace(second.page);
    await page2Ready(second.page, pageId);
  } finally {
    await second.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

async function page2Ready(page: Page, pageId: string): Promise<void> {
  await expect(mainView(page)).toHaveAttribute('data-page-id', pageId);
  await expectMainPage(page, 'Linked page');
}
