// Tabs that switch back instantly (PLAN.md P13.2): the last few page tabs stay mounted while
// hidden, so a tab comes back as it was (no loading, same scroll and caret); a page is in at
// most one editor; a tab that was not kept comes back at the block that was at the top.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { fillPage } from '../helpers/fixtures';
import { launchApp } from './helpers/app';
import { waitForSaved, waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

interface Profile {
  dir: string;
  longId: string;
}

function longProfile(): Profile {
  let longId = '';
  const dir = preparedProfile((ws) => {
    longId = addPage(ws, ws.rootId, 'Long');
    fillPage(ws, longId, 300);
    addPage(ws, ws.rootId, 'Other');
  });
  return { dir, longId };
}

async function open(page: Page, title: string, modifiers: ('Control' | 'Shift')[] = []) {
  await sidebarRow(page, title).getByTestId('sidebar-link').click({ modifiers });
}

/** The block whose text is in the middle of the main view, by its ID. */
function blockInView(page: Page): Promise<string> {
  return mainView(page).evaluate((view) => {
    const box = view.getBoundingClientRect();
    const content = view.querySelector('.bn-editor')!.getBoundingClientRect();
    const hit = document.elementFromPoint(
      content.left + content.width / 2,
      box.top + box.height / 2,
    );
    const block = hit?.closest<HTMLElement>('.bn-block-outer[data-id]');
    return block?.dataset.id ?? '';
  });
}

/** How far a block's top edge is from the main view's top. */
function blockOffset(page: Page, blockId: string): Promise<number> {
  return mainView(page).evaluate((view, id) => {
    const block = view.querySelector(`.bn-block-outer[data-id="${id}"]`)!;
    return block.getBoundingClientRect().top - view.getBoundingClientRect().top;
  }, blockId);
}

const blockText = (page: Page, blockId: string) =>
  page.locator(`.bn-block-outer[data-id="${blockId}"] .bn-inline-content`).first();

test('a tab switched away from and back shows as it was: no loading, same scroll and caret', async () => {
  const profile = longProfile();
  const launched = await launchApp({ userDataDir: profile.dir });
  try {
    const { page } = launched;
    await waitForWorkspace(page);
    await open(page, 'Long');
    await expectMainPage(page, 'Long');
    await mainView(page).evaluate((view) => {
      view.scrollTop = 1500;
    });
    const blockId = await blockInView(page);
    expect(blockId).not.toBe('');
    await blockText(page, blockId).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' ZQX');
    const scrolled = await mainView(page).evaluate((view) => view.scrollTop);
    await page.evaluate(() => {
      (window as unknown as { kept: Element | null }).kept = document.querySelector(
        '[data-testid="main-view"]',
      );
    });

    // Another tab in front: the first one's view leaves the document, but stays alive.
    await open(page, 'Other', ['Control', 'Shift']);
    await expectMainPage(page, 'Other');
    await expect(mainView(page)).toHaveCount(1);
    expect(
      await page.evaluate(() => (window as unknown as { kept: Element }).kept.isConnected),
    ).toBe(false);

    // Back: the very same view, at the same place, with the caret where it was.
    await page.getByTestId('tab').first().click();
    await expectMainPage(page, 'Long');
    await expect(page.getByText('Loading…')).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { kept: Element }).kept ===
          document.querySelector('[data-testid="main-view"]'),
      ),
    ).toBe(true);
    expect(await mainView(page).evaluate((view) => view.scrollTop)).toBe(scrolled);
    await page.keyboard.type('W');
    await expect(blockText(page, blockId)).toContainText('ZQXW');

    // Ctrl+Tab goes back and forth the same way.
    await page.keyboard.press('Control+Tab');
    await expectMainPage(page, 'Other');
    await page.keyboard.press('Control+Tab');
    await expectMainPage(page, 'Long');
    expect(await mainView(page).evaluate((view) => view.scrollTop)).toBe(scrolled);
  } finally {
    await launched.close();
    rmSync(profile.dir, { recursive: true, force: true });
  }
});

test('a page is in one editor: opening it in another tab drops the hidden copy', async () => {
  const profile = longProfile();
  const launched = await launchApp({ userDataDir: profile.dir });
  try {
    const { page } = launched;
    await waitForWorkspace(page);
    await open(page, 'Long');
    await expectMainPage(page, 'Long');
    await page.evaluate(() => {
      (window as unknown as { kept: Element | null }).kept = document.querySelector(
        '[data-testid="main-view"]',
      );
    });
    // A second tab, then the same page in it: the first tab's editor goes.
    await open(page, 'Other', ['Control', 'Shift']);
    await expectMainPage(page, 'Other');
    await open(page, 'Long');
    await expectMainPage(page, 'Long');
    const first = await blockInView(page);
    await blockText(page, first).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' FROM-SECOND');
    await waitForSaved(page);

    // The first tab loads the page again and shows the edit.
    await page.getByTestId('tab').first().click();
    await expectMainPage(page, 'Long');
    await expect(blockText(page, first)).toContainText('FROM-SECOND');
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { kept: Element }).kept ===
          document.querySelector('[data-testid="main-view"]'),
      ),
    ).toBe(false);
  } finally {
    await launched.close();
    rmSync(profile.dir, { recursive: true, force: true });
  }
});

test('edits typed just before switching are saved while the tab is hidden', async () => {
  const profile = longProfile();
  const launched = await launchApp({ userDataDir: profile.dir });
  try {
    const { page } = launched;
    await waitForWorkspace(page);
    await open(page, 'Long');
    await expectMainPage(page, 'Long');
    const blockId = await blockInView(page);
    await blockText(page, blockId).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' TYPED-THEN-HIDDEN');
    await open(page, 'Other', ['Control', 'Shift']);
    await expectMainPage(page, 'Other');
    // Read back from the store, not from the hidden editor.
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const bridge = (
            window as unknown as {
              mynote: {
                call(
                  op: string,
                  payload: unknown,
                ): Promise<{ ok: boolean; value?: { rows: { content: unknown }[] } }>;
              };
            }
          ).mynote;
          const result = await bridge.call('blocks.loadTree', { rootId: id });
          return JSON.stringify(result.value?.rows.map((r) => r.content) ?? []);
        }, profile.longId),
      )
      .toContain('TYPED-THEN-HIDDEN');
  } finally {
    await launched.close();
    rmSync(profile.dir, { recursive: true, force: true });
  }
});

test('a tab that was not kept comes back at the block that was at the top, even as content above grows', async () => {
  const profile = longProfile();
  const first = await launchApp({ userDataDir: profile.dir });
  try {
    const { page } = first;
    await waitForWorkspace(page);
    await open(page, 'Long');
    await expectMainPage(page, 'Long');
    await mainView(page).evaluate((view) => {
      view.scrollTop = 2400;
    });
    // The position is reported a moment after scrolling, then saved with the tabs.
    await page.waitForTimeout(800);
  } finally {
    await first.app.close();
  }
  // ui-state.json: the tab session under the workspace's ID (beside the theme).
  const state = Object.values(
    JSON.parse(readFileSync(join(profile.dir, 'ui-state.json'), 'utf8')) as Record<string, unknown>,
  ).find((value) => typeof value === 'object' && value !== null && 'tabs' in value) as {
    tabs: { current: { scroll?: { mainAnchor?: { blockId: string; offset: number } } } }[];
  };
  const anchor = state.tabs[0]!.current.scroll!.mainAnchor!;
  expect(anchor.blockId).toMatch(/^[0-9a-f-]{36}$/);

  // After a restart nothing is kept: the page loads, invisible until it is placed.
  const again = await launchApp({ userDataDir: profile.dir });
  try {
    const { page } = again;
    await waitForWorkspace(page);
    await expectMainPage(page, 'Long');
    await expect.poll(() => blockOffset(page, anchor.blockId)).toBeCloseTo(anchor.offset, 0);
    // Content that lays out late above the block (as an image does) does not move it.
    await mainView(page).evaluate((view) => {
      const tall = document.createElement('div');
      tall.style.height = '420px';
      view.querySelector('header')!.prepend(tall);
    });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
    expect(Math.abs((await blockOffset(page, anchor.blockId)) - anchor.offset)).toBeLessThan(2);
    // The reader scrolls: the page is theirs again.
    await mainView(page).hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => blockOffset(page, anchor.blockId)).toBeLessThan(anchor.offset - 200);
  } finally {
    await again.close();
  }
});
