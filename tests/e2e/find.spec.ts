// Find in page (PLAN.md P13.5): Ctrl+F opens a bar in the page area's top-right corner that finds
// in the page's text with MyNote's rules for accents, counts and steps through the matches,
// highlights them without touching BlockNote's DOM, opens a closed toggle holding the current
// one, follows edits, and leaves the match selected on Escape. Web tabs: web-tabs.spec.ts.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { keysBetween, type BlockChange } from '@mynote/model';
import { applyChanges, createPage } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

const plain = (text: string) => [{ type: 'text' as const, text, styles: {} }];

const bar = (page: Page) => page.getByTestId('find-bar');
const input = (page: Page) => page.getByTestId('find-input');
const count = (page: Page) => page.getByTestId('find-count');

/** The text of each highlighted match, and of the current one. */
function highlights(page: Page): Promise<{ all: string[]; current: string | null }> {
  return page.evaluate(() => {
    const read = (name: string) =>
      [...((CSS.highlights.get(name) as Set<AbstractRange> | undefined) ?? [])].map((range) =>
        (range as Range).toString(),
      );
    return { all: read('mynote-find'), current: read('mynote-find-current')[0] ?? null };
  });
}

/** Whether the current match is inside the main view's shown area. */
function currentShown(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const range = [...(CSS.highlights.get('mynote-find-current') ?? [])][0] as Range | undefined;
    const view = document.querySelector('[data-testid="main-view"]')!.getBoundingClientRect();
    const rect = range?.getBoundingClientRect();
    return !!rect && rect.height > 0 && rect.top >= view.top && rect.bottom <= view.bottom;
  });
}

test('Ctrl+F finds in the page: counts, steps, wraps, accents, toggles, edits and Escape', async () => {
  let toggle = '';
  // "Tìm": a line with the word twice, 40 filler lines, a closed toggle holding it, a last line.
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Khác');
    const pageId = createPage(ws.db, { parentId: ws.rootId, title: 'Tìm' }).page.id;
    const keys = keysBetween(null, null, 44);
    toggle = randomUUID();
    const changes: BlockChange[] = [
      { text: 'Tiếng Việt và tieng viet' },
      ...Array.from({ length: 40 }, (_, i) => ({ text: `Dòng thứ ${i + 1}` })),
      { text: 'Chi tiết', id: toggle, type: 'toggleListItem' },
      { text: 'Cuối trang: tiếng chim' },
    ].map((block, i) => ({
      op: 'upsert' as const,
      id: block.id ?? randomUUID(),
      type: block.type ?? 'paragraph',
      parentId: pageId,
      sortKey: keys[i]!,
      content: plain(block.text),
      props: {},
    }));
    changes.push({
      op: 'upsert',
      id: randomUUID(),
      type: 'paragraph',
      parentId: toggle,
      sortKey: 'a0',
      content: plain('Hạn chót: tiếng Anh'),
      props: {},
    });
    applyChanges(ws.db, { batchId: randomUUID(), rootId: pageId, changes });
  });
  const launched = await launchApp({ userDataDir: profile });
  try {
    const { page } = launched;
    await waitForWorkspace(page);
    await sidebarRow(page, 'Tìm').click();
    await expectMainPage(page, 'Tìm');
    const view = mainView(page);
    const toggleButton = view.locator(`[data-id="${toggle}"] .bn-toggle-button`).first();
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'false');

    // Ctrl+F opens the bar in the page area's top-right corner, with the focus in its box.
    await view.locator('.bn-inline-content').first().click();
    await page.keyboard.press('Control+f');
    await expect(bar(page)).toBeVisible();
    await expect(input(page)).toBeFocused();
    const barBox = (await bar(page).boundingBox())!;
    const viewBox = (await view.boundingBox())!;
    expect(barBox.x + barBox.width).toBeGreaterThan(viewBox.x + viewBox.width - 60);
    expect(barBox.y).toBeLessThan(viewBox.y + 30);

    // A word without accents finds every accent; the first match is current.
    await page.keyboard.type('tieng');
    await expect(count(page)).toHaveText('1/4');
    expect(await highlights(page)).toEqual({
      all: ['Tiếng', 'tieng', 'tiếng', 'tiếng'],
      current: 'Tiếng',
    });

    // Enter steps; the match in the closed toggle opens it and is scrolled into view.
    await page.keyboard.press('Enter');
    await expect(count(page)).toHaveText('2/4');
    await page.keyboard.press('Enter');
    await expect(count(page)).toHaveText('3/4');
    await expect(toggleButton).toHaveAttribute('aria-expanded', 'true');
    expect((await highlights(page)).current).toBe('tiếng');
    await expect.poll(() => currentShown(page)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(count(page)).toHaveText('4/4');
    await expect.poll(() => currentShown(page)).toBe(true);

    // It wraps both ways; Shift+Enter, F3, Ctrl+G and the buttons step too.
    await page.keyboard.press('Enter');
    await expect(count(page)).toHaveText('1/4');
    await expect.poll(() => currentShown(page)).toBe(true);
    await page.keyboard.press('Shift+Enter');
    await expect(count(page)).toHaveText('4/4');
    await page.keyboard.press('F3');
    await expect(count(page)).toHaveText('1/4');
    await page.keyboard.press('Shift+F3');
    await expect(count(page)).toHaveText('4/4');
    await page.keyboard.press('Control+g');
    await expect(count(page)).toHaveText('1/4');
    await page.keyboard.press('Control+Shift+G');
    await expect(count(page)).toHaveText('4/4');
    await page.getByTestId('find-next').click();
    await expect(count(page)).toHaveText('1/4');
    await page.getByTestId('find-previous').click();
    await expect(count(page)).toHaveText('4/4');

    // Typed with accents, it must match them; nothing found shows 0/0.
    // A new query starts at the first match in view (the end of the page is shown).
    await input(page).fill('tiếng');
    await expect(count(page)).toHaveText('2/3');
    expect((await highlights(page)).all).toEqual(['Tiếng', 'tiếng', 'tiếng']);
    await input(page).fill('không có');
    await expect(count(page)).toHaveText('0/0');
    await expect(bar(page)).toHaveAttribute('data-none', 'true');
    expect((await highlights(page)).all).toEqual([]);

    // Typing in the page while the bar is open updates the count.
    await input(page).fill('chim');
    await expect(count(page)).toHaveText('1/1');
    const last = view.locator('.bn-inline-content', { hasText: 'Cuối trang' });
    await last.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' và chim sẻ');
    await expect(count(page)).toHaveText(/^\d\/2$/);
    await expect(bar(page)).toBeVisible();

    // Escape (from the box) closes the bar and leaves the current match selected: typing
    // replaces it.
    await page.keyboard.press('Control+f');
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue('chim');
    await page.keyboard.press('Enter');
    const current = (await count(page).textContent())!;
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    expect((await highlights(page)).all).toEqual([]);
    await page.keyboard.type('cò');
    await expect(last).toHaveText(
      current.startsWith('1')
        ? 'Cuối trang: tiếng cò và chim sẻ'
        : 'Cuối trang: tiếng chim và cò sẻ',
    );

    // The selected text fills the box; × closes it.
    await last.dblclick({ position: { x: 8, y: 8 } });
    await page.keyboard.press('Control+f');
    await expect(input(page)).toHaveValue('Cuối');
    await expect(count(page)).toHaveText('1/1');
    await page.getByTestId('find-close').click();
    await expect(bar(page)).toHaveCount(0);
    expect((await highlights(page)).all).toEqual([]);

    // F3 with the bar closed opens it with the last query.
    await page.keyboard.press('F3');
    await expect(input(page)).toHaveValue('Cuối');
    await expect(count(page)).toHaveText('1/1');

    // Another tab closes it (Ctrl+click opens the page in a tab behind this one).
    await sidebarRow(page, 'Khác').click({ modifiers: ['Control'] });
    await page.locator('[data-testid="tab"][title="Khác"]').click();
    await expectMainPage(page, 'Khác');
    await expect(bar(page)).toHaveCount(0);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('Match case, whole word and accents in the find bar and the search dialog, kept for the device', async () => {
  // "Từ": four blocks that tell the toggles apart.
  const profile = preparedProfile((ws) => {
    const pageId = createPage(ws.db, { parentId: ws.rootId, title: 'Từ' }).page.id;
    const keys = keysBetween(null, null, 4);
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: ['con mèo', 'còn lại', 'Con đường', 'connect'].map((text, i) => ({
        op: 'upsert' as const,
        id: randomUUID(),
        type: 'paragraph',
        parentId: pageId,
        sortKey: keys[i]!,
        content: plain(text),
        props: {},
      })),
    });
  });
  let launched = await launchApp({ userDataDir: profile });
  try {
    let page = launched.page;
    await waitForWorkspace(page);
    await sidebarRow(page, 'Từ').click();
    await expectMainPage(page, 'Từ');
    const toggle = (option: string) => page.getByTestId(`find-option-${option}`);

    await page.keyboard.press('Control+f');
    await page.keyboard.type('con');
    await expect(count(page)).toHaveText('1/4');
    for (const option of ['matchCase', 'wholeWord', 'matchAccents']) {
      await expect(toggle(option)).toHaveAttribute('aria-pressed', 'false');
    }
    // Alt+A: every accent (còn goes); Alt+W: whole words (connect goes); Alt+C: case (Con goes).
    await page.keyboard.press('Alt+a');
    await expect(toggle('matchAccents')).toHaveAttribute('aria-pressed', 'true');
    await expect(count(page)).toHaveText(/\/3$/);
    await page.keyboard.press('Alt+w');
    await expect(count(page)).toHaveText(/\/2$/);
    await page.keyboard.press('Alt+c');
    await expect(count(page)).toHaveText('1/1');
    expect((await highlights(page)).all).toEqual(['con']);
    await expect(input(page)).toBeFocused();
    // A click toggles too, and leaves the focus in the box.
    await toggle('matchCase').click();
    await expect(toggle('matchCase')).toHaveAttribute('aria-pressed', 'false');
    await expect(count(page)).toHaveText(/\/2$/);
    await expect(input(page)).toBeFocused();
    await page.keyboard.press('Alt+c');
    await page.keyboard.press('Escape');

    // Kept for this device: after a restart both boxes start with them on.
    await launched.close();
    launched = await launchApp({ userDataDir: profile });
    page = launched.page;
    await waitForWorkspace(page);
    await expectMainPage(page, 'Từ');
    await page.keyboard.press('Control+k');
    const dialog = page.getByTestId('search-dialog');
    await expect(dialog).toBeVisible();
    for (const option of ['matchCase', 'wholeWord', 'matchAccents']) {
      await expect(dialog.getByTestId(`find-option-${option}`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    const results = dialog.getByTestId('search-result');
    await page.keyboard.type('con');
    await expect(results).toHaveCount(1);
    await expect(results).toContainText('con mèo');
    // Alt keys in the search box; the find bar shares the setting.
    await page.keyboard.press('Alt+c');
    await expect(results).toHaveCount(2);
    await page.keyboard.press('Alt+a');
    await page.keyboard.press('Alt+w');
    await expect(results).toHaveCount(4);
    await page.keyboard.press('Alt+a');
    await expect(results).toHaveCount(3);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+f');
    await expect(toggle('matchAccents')).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle('matchCase')).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle('wholeWord')).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
