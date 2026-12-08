// The native archive (ARCHITECTURE.md §11.3): Export everything writes what was just typed; Open a
// MyNote archive builds a new workspace in an empty folder, and Switch to it opens it in place,
// for this run and the next.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import {
  expectMainPage,
  mainView,
  newPageFromSidebar,
  sidebarRow,
  sidebarTitles,
  typeAtEnd,
} from './helpers/pages';

let launched: LaunchedApp | null = null;
const folders: string[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mynote-e2e-archive-'));
  folders.push(dir);
  return dir;
}

async function choose(page: LaunchedApp['page'], item: string): Promise<void> {
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('an exported archive opens as a new workspace and the app switches to it', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  await newPageFromSidebar(page, 'Sổ lưu trữ');
  await sidebarRow(page, 'Sổ lưu trữ').click();
  await expectMainPage(page, 'Sổ lưu trữ');
  // Typed just before the export, without waiting for the save: the export saves it first.
  await typeAtEnd(mainView(page), 'Dòng viết ngay trước khi xuất');

  const out = scratch();
  const archive = join(out, 'MyNote.zip');
  await mockDialogs(app, { save: archive });
  await choose(page, 'Export everything (MyNote archive)');
  await expect(page.getByTestId('notice').filter({ hasText: 'Exported' })).toContainText(
    'MyNote.zip',
  );
  expect(existsSync(archive)).toBe(true);

  // A page made after the export is not in the archive.
  await newPageFromSidebar(page, 'Sau khi xuất');

  const target = join(scratch(), 'Bản sao');
  await mockDialogs(app, { openSequence: [[archive], [target]] });
  await choose(page, 'Open a MyNote archive');
  const opened = page.getByTestId('notice').filter({ hasText: 'new workspace' });
  await expect(opened).toContainText('“Bản sao”');
  expect(existsSync(join(target, 'mynote.sqlite'))).toBe(true);
  // Opening it changes nothing yet: this workspace is still open.
  await expect(sidebarRow(page, 'Sau khi xuất')).toBeVisible();

  await opened.getByTestId('notice-action').click();
  await expect(sidebarRow(page, 'Sổ lưu trữ')).toBeVisible();
  await expect(sidebarRow(page, 'Sau khi xuất')).toHaveCount(0);
  await sidebarRow(page, 'Sổ lưu trữ').click();
  await expectMainPage(page, 'Sổ lưu trữ');
  await expect(mainView(page)).toContainText('Dòng viết ngay trước khi xuất');
  const settings = JSON.parse(readFileSync(join(launched.userDataDir, 'settings.json'), 'utf8'));
  expect(settings.workspaceDir).toBe(target);

  // The next start opens the new workspace too.
  const profile = launched.userDataDir;
  await app.close();
  launched = await launchApp({ userDataDir: profile });
  await waitForWorkspace(launched.page);
  expect(await sidebarTitles(launched.page)).toEqual(['Getting started', 'Sổ lưu trữ']);
});

test('a file that is not a MyNote archive, or a folder that is not empty, is refused', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const dir = scratch();

  const notZip = join(dir, 'notes.zip');
  writeFileSync(notZip, 'plain text');
  await mockDialogs(app, { openSequence: [[notZip], [join(dir, 'new')]] });
  await choose(page, 'Open a MyNote archive');
  await expect(page.getByTestId('notice').filter({ hasText: 'could not be opened' })).toContainText(
    'not a ZIP archive',
  );
  expect(existsSync(join(dir, 'new'))).toBe(false);

  const archive = join(dir, 'a.zip');
  await mockDialogs(app, { save: archive });
  await choose(page, 'Export everything (MyNote archive)');
  await expect(page.getByTestId('notice').filter({ hasText: 'Exported' })).toBeVisible();
  writeFileSync(join(dir, 'placeholder'), '');
  await mockDialogs(app, { openSequence: [[archive], [dir]] });
  await choose(page, 'Open a MyNote archive');
  await expect(
    page.getByTestId('notice').filter({ hasText: 'Choose an empty folder' }),
  ).toBeVisible();
  expect(existsSync(join(dir, 'mynote.sqlite'))).toBe(false);
});
