// Helpers for pages, the sidebar, tabs and the side peek (PLAN.md P3).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPage, listChildPages, openWorkspace, type Workspace } from '@mynote/store';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { STORE_MIGRATIONS } from '../../helpers/temp-dir';

/** A profile whose workspace is prepared before the first launch. */
export function preparedProfile(prepare: (ws: Workspace, starterPageId: string) => void): string {
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  const ws = openWorkspace({
    dir: join(profile, 'workspace'),
    create: true,
    migrationsFolder: STORE_MIGRATIONS,
  });
  try {
    prepare(ws, listChildPages(ws.db, ws.rootId)[0]!.id);
  } finally {
    ws.close();
  }
  return profile;
}

export function addPage(ws: Workspace, parentId: string, title: string): string {
  return createPage(ws.db, { parentId, title }).page.id;
}

export interface SidebarEntry {
  title: string;
  depth: number;
}

/** The sidebar tree as shown: titles with their depth. */
export function sidebarTree(page: Page): Promise<SidebarEntry[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="sidebar-item"]')].map((item) => {
      let depth = 0;
      for (let p = item.parentElement; p; p = p.parentElement) {
        if (p.getAttribute('data-testid') === 'sidebar-item') depth += 1;
      }
      const title = item.querySelector(
        ':scope > [data-testid="sidebar-row"] [data-testid="sidebar-title"]',
      );
      return { title: title?.textContent?.trim() ?? '', depth };
    }),
  );
}

/** Titles only. */
export async function sidebarTitles(page: Page): Promise<string[]> {
  return (await sidebarTree(page)).map((e) => e.title);
}

/** The row of a page in the sidebar, by exact title. */
export function sidebarRow(page: Page, title: string): Locator {
  const exact = new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return page
    .locator('[data-testid="sidebar-item"] > [data-testid="sidebar-row"]')
    .filter({ has: page.getByTestId('sidebar-title').filter({ hasText: exact }) })
    .first();
}

export async function sidebarMenu(page: Page, title: string, item: string): Promise<void> {
  const row = sidebarRow(page, title);
  await row.hover();
  await row.getByTestId('sidebar-menu').click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** Creates a top-level page from the sidebar and names it. */
export async function newPageFromSidebar(page: Page, title: string): Promise<void> {
  await page.getByTestId('new-page').click();
  const input = page.getByTestId('sidebar-rename');
  await input.fill(title);
  await input.press('Enter');
  await expect(sidebarRow(page, title)).toBeVisible();
}

export function mainView(page: Page): Locator {
  return page.getByTestId('main-view');
}

export function peekView(page: Page): Locator {
  return page.getByTestId('peek-view');
}

/** Waits until the main view shows the page with this title. */
export async function expectMainPage(page: Page, title: string): Promise<void> {
  await expect(mainView(page).getByTestId('page-title')).toHaveValue(title);
  await expect(mainView(page).locator('.bn-editor[contenteditable="true"]')).toBeVisible();
}

/** Types at the end of the last block of an editor. */
export async function typeAtEnd(view: Locator, text: string): Promise<void> {
  await view
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .last()
    .locator('.bn-inline-content')
    .click();
  await view.page().keyboard.press('End');
  await view.page().keyboard.type(text);
}

export async function workspaceId(page: Page): Promise<string> {
  const result = await page.evaluate(() =>
    (
      window as unknown as {
        mynote: { call(op: 'ping', payload: object): Promise<{ value: { workspaceId: string } }> };
      }
    ).mynote.call('ping', {}),
  );
  return result.value.workspaceId;
}

export function writeClipboard(app: ElectronApplication, text: string): Promise<void> {
  return app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);
}

export function tabTitles(page: Page): Promise<string[]> {
  return page
    .getByTestId('tab')
    .evaluateAll((tabs) => tabs.map((t) => t.getAttribute('title') ?? ''));
}
