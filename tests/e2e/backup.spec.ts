// Backup and restore (ARCHITECTURE.md §11.4): Back up now copies what was just typed into a backup
// folder; Restore a backup makes a new workspace from it, kept apart from the original; the
// workspace menu switches to it and back to the default workspace.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
  const dir = mkdtempSync(join(tmpdir(), 'mynote-e2e-backup-'));
  folders.push(dir);
  return dir;
}

async function choose(page: LaunchedApp['page'], item: string): Promise<void> {
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('a backup restores as a separate workspace, and the menu switches to it and back', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  await expect(page.getByTestId('workspace-name')).toHaveText('MyNote');
  await newPageFromSidebar(page, 'Sổ sao lưu');
  await sidebarRow(page, 'Sổ sao lưu').click();
  await expectMainPage(page, 'Sổ sao lưu');
  // Typed just before the backup, without waiting for the save: the backup saves it first.
  await typeAtEnd(mainView(page), 'Dòng viết ngay trước khi sao lưu');

  const parent = scratch();
  await mockDialogs(app, { openSequence: [[parent]] });
  await choose(page, 'Back up now');
  await expect(page.getByTestId('notice').filter({ hasText: 'Backed up' })).toContainText(
    'MyNote backup',
  );
  const [name] = readdirSync(parent);
  expect(name).toMatch(/^MyNote backup \d{4}-\d\d-\d\d \d\d-\d\d$/);
  const backup = join(parent, name!);
  expect(existsSync(join(backup, 'backup.json'))).toBe(true);

  // A page made after the backup is not in it.
  await newPageFromSidebar(page, 'Sau khi sao lưu');

  const target = join(scratch(), 'Bản khôi phục');
  await mockDialogs(app, { openSequence: [[backup], [target]] });
  await choose(page, 'Restore a backup');
  const restored = page.getByTestId('notice').filter({ hasText: 'new workspace' });
  await expect(restored).toContainText('“Bản khôi phục”');
  // The original is open on this computer, so the copy gets its own identity.
  await expect(restored).toContainText('kept apart');
  await expect(sidebarRow(page, 'Sau khi sao lưu')).toBeVisible();

  await restored.getByTestId('notice-action').click();
  await expect(page.getByTestId('workspace-name')).toHaveText('Bản khôi phục');
  await expect(sidebarRow(page, 'Sau khi sao lưu')).toHaveCount(0);
  await sidebarRow(page, 'Sổ sao lưu').click();
  await expectMainPage(page, 'Sổ sao lưu');
  await expect(mainView(page)).toContainText('Dòng viết ngay trước khi sao lưu');
  const settingsPath = join(launched.userDataDir, 'settings.json');
  expect(JSON.parse(readFileSync(settingsPath, 'utf8')).workspaceDir).toBe(target);

  // Back to the default workspace from the workspace menu.
  await page.getByTestId('workspace-menu').click();
  await page.getByRole('menuitem', { name: 'MyNote (default)' }).click();
  await expect(page.getByTestId('workspace-name')).toHaveText('MyNote');
  await expect(sidebarRow(page, 'Sau khi sao lưu')).toBeVisible();
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  expect(settings.workspaceDir).toBeUndefined();
  expect(settings.recentWorkspaces.map((w: { dir: string }) => w.dir)).toContain(target);

  // And the restored one is still offered.
  await page.getByTestId('workspace-menu').click();
  await expect(page.getByRole('menuitem', { name: 'Bản khôi phục' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('a folder that is not a backup is refused and nothing is created', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const dir = scratch();
  writeFileSync(join(dir, 'notes.txt'), 'plain text');
  const target = join(scratch(), 'new');
  await mockDialogs(app, { openSequence: [[dir], [target]] });
  await choose(page, 'Restore a backup');
  await expect(
    page.getByTestId('notice').filter({ hasText: 'could not be restored' }),
  ).toContainText('no backup.json');
  expect(existsSync(target)).toBe(false);

  // With no other workspace yet, the menu says so.
  await page.getByTestId('workspace-menu').click();
  await expect(page.getByRole('menuitem', { name: 'No other workspaces yet' })).toBeVisible();
});
