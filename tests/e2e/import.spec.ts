// Import → Notion export (ARCHITECTURE.md §11.2): a ZIP chosen in the file dialog arrives as pages
// at the end of the sidebar, opens, survives a restart, and reports what it changed.
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, sidebarRow, sidebarTitles } from './helpers/pages';

const FIXTURE = join(import.meta.dirname, '../fixtures/notion-export/test-page.zip');
const ROOT_TITLE = 'MyNote — bộ mẫu import Notion';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

async function chooseImport(page: LaunchedApp['page']): Promise<void> {
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: 'Notion export (HTML, ZIP)' }).click();
}

test('a Notion export imports as pages with databases, files and a report', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  await mockDialogs(app, { open: [FIXTURE] });
  await chooseImport(page);

  // The imported page opens, and sits at the end of the sidebar.
  await expectMainPage(page, ROOT_TITLE);
  await expect(sidebarRow(page, ROOT_TITLE)).toBeVisible();
  expect((await sidebarTitles(page)).at(-1)).toBe(ROOT_TITLE);

  const view = mainView(page);
  await expect(view.getByTestId('database')).toHaveCount(2);
  await expect(view.getByTestId('database').nth(1).getByTestId('database-row')).toHaveCount(3);
  await expect(view.getByTestId('image-block')).toHaveCount(1);
  await expect(view.getByTestId('file-block')).toContainText('tep-dinh-kem.txt');
  await expect(view.getByTestId('fallback-block').first()).toBeVisible();
  await expect(
    view.locator('.bn-block-content[data-content-type="heading"]').first(),
  ).toContainText('Tiêu đề cấp 1');

  // The notice sums it up; Details lists what was changed or left out.
  const notice = page.getByTestId('notice').filter({ hasText: 'Imported 3 pages' });
  await expect(notice).toContainText('2 databases with 5 records, 2 files');
  await notice.getByTestId('notice-action').click();
  const report = page.getByTestId('import-report');
  await expect(report.getByTestId('import-summary')).toContainText('Imported 3 pages');
  await expect(report.locator('[data-code="columns-flattened"]')).toHaveCount(1);
  await expect(report.locator('[data-code="file-skipped"]')).toContainText('bien-ban.txt');
  await page.keyboard.press('Escape');
  await expect(report).toHaveCount(0);

  // Everything was written before the notice: it is all there after a restart.
  const profile = launched.userDataDir;
  await app.close();
  launched = await launchApp({ userDataDir: profile });
  await waitForWorkspace(launched.page);
  await sidebarRow(launched.page, ROOT_TITLE).click();
  await expectMainPage(launched.page, ROOT_TITLE);
  await expect(mainView(launched.page).getByTestId('database')).toHaveCount(2);
});

test('a file that is not a Notion export is refused with a reason, and nothing is added', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const before = await sidebarTitles(page);
  const notZip = join(tmpdir(), `mynote-e2e-not-a-zip-${Date.now()}.zip`);
  writeFileSync(notZip, '<html><body>not a zip</body></html>');
  try {
    await mockDialogs(app, { open: [notZip] });
    await chooseImport(page);
    await expect(page.getByTestId('notice').filter({ hasText: 'Import failed' })).toContainText(
      'not a ZIP archive',
    );
  } finally {
    rmSync(notZip, { force: true });
  }
  expect(await sidebarTitles(page)).toEqual(before);

  // Cancelling the dialog does nothing at all.
  await mockDialogs(app, {});
  await chooseImport(page);
  await expect(page.getByTestId('notice').filter({ hasText: 'Importing' })).toHaveCount(0);
  expect(await sidebarTitles(page)).toEqual(before);
});
