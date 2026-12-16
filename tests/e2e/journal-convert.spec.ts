// Convert into Journal (PLAN.md P14.8, ARCHITECTURE.md §14.3): a Notion journal imported as pages
// is reviewed in a dialog (every guess listed, a week and a day that can be changed), converted in
// one step, and read in the Journal; the source page stays.
import { randomUUID } from 'node:crypto';
import { setUpWeek, writeImport, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { notionJournal } from '../helpers/notion-journal';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { goToWeek } from './helpers/journal';
import { expectMainPage, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

function profile(): string {
  return preparedProfile((ws: Workspace) => {
    writeImport(ws.db, {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'Export.zip',
      parentId: ws.rootId,
      roots: [notionJournal().root],
      origins: [],
      report: {},
    });
  });
}

const weekSection = (page: Page, weekStart: string) =>
  page.locator(`[data-testid="journal-week"][data-week-start="${weekStart}"]`);

test('a Notion journal is reviewed, converted and read in the Journal', async () => {
  launched = await launchApp({ userDataDir: profile() });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Nhật ký').click();
  await expectMainPage(page, 'Nhật ký');

  await page.getByTestId('page-menu').click();
  await page.getByRole('menuitem', { name: 'Convert into Journal…' }).click();
  const dialog = page.getByTestId('journal-convert');
  const summary = dialog.getByTestId('journal-convert-summary');
  await expect(summary).toContainText('becomes 3 weeks and 9 days');
  await expect(summary).toContainText('to the week of 12 Jan 2026');
  const check = dialog.getByTestId('journal-convert-check');
  await expect(check).toContainText('labelled “8/11”');
  await expect(check).toContainText('has writing but no date');
  await expect(dialog.getByTestId('journal-convert-merged')).toContainText('copy of');
  await expect(dialog.getByTestId('journal-convert-left')).toContainText('Video hay');

  // The week without a table goes a week later; the heading naming 30 Dec goes into that day.
  const weekNotice = check.locator('li', { hasText: 'Tuần 2 - bận' });
  await weekNotice.getByTestId('journal-convert-week').selectOption('2026-01-19');
  await expect(summary).toContainText('to the week of 19 Jan 2026');
  await check.getByTestId('journal-convert-into-day').check();
  await expect(check.locator('li', { hasText: 'Suy ngẫm 30/12' })).toContainText('as you chose');

  await dialog.getByTestId('journal-convert-confirm').click();
  await expect(dialog.getByTestId('journal-convert-done')).toContainText(
    'Converted “Nhật ký”: 3 weeks (3 new weeks), 10 days',
  );
  await dialog.getByTestId('journal-convert-open').click();
  await expect(dialog).toHaveCount(0);

  // The week cut by the year's end is one week, read with an editor like any other.
  await goToWeek(page, '2025-12-29');
  const week = weekSection(page, '2025-12-29');
  await expect(week.locator('.bn-editor')).toBeVisible();
  const monday = week.locator('[data-testid="journal-day"][data-date="2025-12-29"]');
  await expect(monday.locator('.bn-inline-content').first()).toHaveText('mệt');
  await expect(monday).toContainText('- Chiều họpnối dòng trên');
  await expect(week.locator('[data-testid="journal-day"][data-date="2025-12-30"]')).toContainText(
    'Suy ngẫm 30/12',
  );
  await expect(week.locator('[data-testid="journal-day"][data-date="2026-01-01"]')).toContainText(
    '- Đêm giao thừa- Năm mới',
  );
  // The week chosen in the review holds the page without a table.
  await goToWeek(page, '2026-01-19');
  await expect(weekSection(page, '2026-01-19').locator('.bn-editor')).toBeVisible();

  // The source page is still there, with its table.
  await sidebarRow(page, 'Nhật ký').click();
  await expectMainPage(page, 'Nhật ký');
});

test('a Journal tab open during the conversion reads its weeks again, toggles with their children', async () => {
  // The week cut by the year's end is in the Journal already, live in a Journal tab.
  launched = await launchApp({
    userDataDir: preparedProfile((ws: Workspace) => {
      writeImport(ws.db, {
        runId: randomUUID(),
        source: 'notion-html',
        name: 'Export.zip',
        parentId: ws.rootId,
        roots: [notionJournal().root],
        origins: [],
        report: {},
      });
      setUpWeek(ws.db, { weekStart: '2025-12-29' });
    }),
  });
  const { page } = launched;
  await waitForWorkspace(page);
  await page.getByTestId('open-journal').click();
  await goToWeek(page, '2025-12-29');
  const week = weekSection(page, '2025-12-29');
  await expect(week.locator('.bn-editor')).toBeVisible();

  // The source page opens in a tab of its own, behind; the Journal's tab stays.
  await sidebarRow(page, 'Nhật ký').click({ button: 'middle' });
  await page.locator('[data-testid="tab"][title="Nhật ký"]').click();
  await expectMainPage(page, 'Nhật ký');
  await page.getByTestId('page-menu').click();
  await page.getByRole('menuitem', { name: 'Convert into Journal…' }).click();
  const dialog = page.getByTestId('journal-convert');
  await expect(dialog.getByTestId('journal-convert-existing')).toContainText(
    'the week of 29 Dec 2025',
  );
  await dialog.getByTestId('journal-convert-confirm').click();
  await expect(dialog.getByTestId('journal-convert-done')).toContainText('(2 new weeks)');
  await dialog.getByTestId('journal-convert-close').click();

  await page.locator('[data-testid="tab"]').first().click();
  await expect(week.locator('.bn-editor')).toBeVisible();
  // The copied toggle came with its child; Monday keeps its own empty block after the new lines.
  await expect(week).toContainText('Chuyện đi làm');
  await expect(week).toContainText('Đi làm là học.');
  const monday = week.locator('[data-testid="journal-day"][data-date="2025-12-29"]');
  await expect(monday.locator('.bn-inline-content')).toHaveCount(4);
  await expect(monday.locator('.bn-inline-content').first()).toHaveText('mệt');
});
