// English study's structure in the app (PLAN.md P15.4, ARCHITECTURE.md §14.6): the sidebar's
// English entry sets it up on request, then opens the study page, which is shown and edited like
// a page with its Topics database but is never moved, duplicated or trashed; its pages and Topics
// records are listed under English.
import { addRecord, createPage, setUpStudy } from '@mynote/store';
import { expect, test } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForSaved, waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

test('English is set up from the sidebar, once, and opens like a page after a restart', async () => {
  const profile = preparedProfile(() => undefined);
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);

  const entry = page.getByTestId('open-study');
  await expect(entry).toHaveText('English');
  await entry.click();
  const dialog = page.getByTestId('study-setup');
  await expect(dialog).toContainText('Topics');
  // Cancel writes nothing: the entry still offers the setup.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await entry.click();
  await page.getByTestId('study-setup-confirm').click();
  await expect(dialog).toBeHidden();

  await expectMainPage(page, 'English');
  await expect(mainView(page).getByTestId('database-title')).toHaveValue('Topics');
  // The study page holds notes around its database, like any page.
  await mainView(page).locator('.bn-inline-content').first().click();
  await page.keyboard.type('Aptis speaking, one topic at a time.');
  await waitForSaved(page);

  await launched.close();
  launched = await launchApp({ userDataDir: profile });
  const again = launched.page;
  await waitForWorkspace(again);
  await again.getByTestId('open-study').click();
  await expect(again.getByTestId('study-setup')).toBeHidden();
  await expectMainPage(again, 'English');
  await expect(mainView(again)).toContainText('Aptis speaking, one topic at a time.');
});

test('the study page is renamed like a page but offers no move, duplicate or trash', async () => {
  const profile = preparedProfile((ws) => {
    setUpStudy(ws.db);
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  await page.getByTestId('open-study').click();
  await expectMainPage(page, 'English');

  await mainView(page).getByTestId('page-title').fill('Tiếng Anh');
  await mainView(page).getByTestId('page-title').press('Enter');
  await expect(page.getByTestId('open-study')).toHaveText('Tiếng Anh');

  await page.getByTestId('page-menu').click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Open in new tab' })).toBeVisible();
  for (const name of ['Duplicate', 'Move to…', 'Move to trash', 'Convert into Journal…']) {
    await expect(menu.getByRole('menuitem', { name })).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  // Not listed among the pages either: it is a fixed entry.
  await expect(sidebarRow(page, 'Tiếng Anh')).toHaveCount(0);
});

test('the sidebar lists the study’s Topics records and pages under English', async () => {
  const profile = preparedProfile((ws) => {
    const { study, topicsId } = setUpStudy(ws.db);
    const daily = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    addRecord(ws.db, { databaseId: topicsId, title: 'Sports and exercise' });
    createPage(ws.db, { parentId: daily.record.id, title: 'Habits and sleep' });
    createPage(ws.db, { parentId: study.id, title: 'Mock test' });
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);

  const tree = page.getByTestId('study-tree');
  await expect(tree.getByTestId('sidebar-title')).toHaveText([
    'Daily life',
    'Sports and exercise',
    'Mock test',
  ]);
  await sidebarRow(page, 'Daily life').getByTestId('sidebar-expand').click();
  await expect(sidebarRow(page, 'Habits and sleep')).toBeVisible();
  await sidebarRow(page, 'Habits and sleep').getByTestId('sidebar-link').click();
  await expectMainPage(page, 'Habits and sleep');
  // The breadcrumb names the study page above the topic.
  await expect(page.getByTestId('view-bar').getByTestId('breadcrumb')).toContainText('English');
});
