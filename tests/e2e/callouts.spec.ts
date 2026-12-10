// Callouts as Notion has them (PLAN.md P11.4): an icon and a coloured box holding blocks, made
// from the slash menu or Turn into, pasted from Notion, and upgraded from the read-only boxes an
// earlier version stored (P11.13).
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { applyChanges } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import {
  endUndoStep,
  focusEnd,
  pasteFormats,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/** Each block's type, depth and text, in document order; a callout also shows its icon. */
function blocks(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.bn-editor [data-node-type="blockOuter"]')].map(
      (outer) => {
        let depth = 0;
        for (let p = outer.parentElement; p; p = p.parentElement) {
          if (p.getAttribute('data-node-type') === 'blockOuter') depth += 1;
        }
        const content = outer.querySelector<HTMLElement>('.bn-block-content');
        const type = content?.getAttribute('data-content-type') ?? '';
        const icon =
          type === 'callout'
            ? (outer.querySelector('[data-testid="callout-icon"]')?.textContent ?? '')
            : '';
        const text = (content?.querySelector('.bn-inline-content')?.textContent ?? '').trim();
        return [`${depth}`, type, icon, text].filter((part) => part).join(' ');
      },
    ),
  );
}

async function blockMenu(page: Page, id: string): Promise<void> {
  await page
    .locator(`.bn-block-outer[data-id="${id}"]`)
    .first()
    .hover({ position: { x: 60, y: 14 } });
  await page.locator('.bn-side-menu [draggable="true"]').click();
}

const calloutId = (page: Page) =>
  page
    .getByTestId('callout')
    .last()
    .evaluate((box) => box.closest('.bn-block-outer')!.getAttribute('data-id')!);

test('the slash menu makes a callout; Enter writes inside it; icon and colour change and are kept', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blocks(page)).length - 1;

  await page.keyboard.type('/callout');
  await expect(page.getByRole('option', { name: /Callout/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ghi nhớ');
  await endUndoStep(page);
  // Enter starts a block inside; Enter on an empty last block inside leaves the callout.
  await page.keyboard.press('Enter');
  await page.keyboard.type('bên trong');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('sau');
  expect((await blocks(page)).slice(before)).toEqual([
    '0 callout 💡 Ghi nhớ',
    '1 paragraph bên trong',
    '0 paragraph sau',
  ]);
  await endUndoStep(page);

  // The icon opens a grid; undo gives the light bulb back.
  await page.getByTestId('callout-icon').click();
  await page.getByTestId('callout-icon-picker').locator('[data-icon="🔥"]').click();
  await expect(page.getByTestId('callout-icon')).toHaveText('🔥');
  await expect(page.getByTestId('callout-icon-picker')).toHaveCount(0);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('callout-icon')).toHaveText('💡');
  await page.keyboard.press('Control+y');
  await expect(page.getByTestId('callout-icon')).toHaveText('🔥');

  // A background colour from the block menu colours the whole box, blocks inside included.
  const id = await calloutId(page);
  await blockMenu(page, id);
  await page.getByText('Colors').hover();
  await page.getByText('Yellow').nth(1).click();
  const box = page.getByTestId('callout');
  await expect(box).toHaveAttribute('data-callout-color', 'yellow');
  await page.keyboard.press('Escape');
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect((await blocks(page)).slice(before)).toEqual([
    '0 callout 🔥 Ghi nhớ',
    '1 paragraph bên trong',
    '0 paragraph sau',
  ]);
  await expect(page.getByTestId('callout')).toHaveAttribute('data-callout-color', 'yellow');
  // The box is drawn once: BlockNote's own colour on the block stays clear.
  expect(
    await page
      .getByTestId('callout')
      .evaluate(
        (el) => getComputedStyle(el.closest('.bn-block')!).backgroundColor === 'rgba(0, 0, 0, 0)',
      ),
  ).toBe(true);
});

test('Turn into makes a callout with the same ID; Backspace at its start makes it text again', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blocks(page)).length - 1;
  await page.keyboard.type('Chú ý');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('chi tiết');
  await endUndoStep(page);
  const ids = await page.evaluate(() =>
    [...document.querySelectorAll('.bn-editor [data-node-type="blockOuter"]')].map((b) =>
      b.getAttribute('data-id'),
    ),
  );
  const parent = ids[before]!;

  await blockMenu(page, parent);
  await page.getByTestId('turn-into').hover();
  await page.getByTestId('turn-into-callout').click();
  expect((await blocks(page)).slice(before)).toEqual([
    '0 callout 💡 Chú ý',
    '1 paragraph chi tiết',
  ]);
  expect(await calloutId(page)).toBe(parent);
  await endUndoStep(page);

  // Backspace at the start of the text: a paragraph again, its block still under it.
  await page.getByTestId('callout').locator('.bn-inline-content').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  expect((await blocks(page)).slice(before)).toEqual(['0 paragraph Chú ý', '1 paragraph chi tiết']);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before)).toEqual([
    '0 callout 💡 Chú ý',
    '1 paragraph chi tiết',
  ]);
  await waitForSaved(page);
});

test('a callout pasted from Notion is a callout', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const formats = (
    JSON.parse(
      readFileSync(join(import.meta.dirname, '../fixtures/notion/image-and-callout.json'), 'utf8'),
    ) as { formats: Record<string, string> }
  ).formats;
  await pasteFormats(page, formats);
  await expect(page.getByTestId('callout')).toHaveCount(1);
  expect(await blocks(page)).toContain('0 callout 💡 Remember this');
  await waitForSaved(page);
});

test('callout boxes stored by an earlier version open as callouts, their blocks inside', async () => {
  const profile = preparedProfile((ws) => {
    const pageId = addPage(ws, ws.rootId, 'Hộp');
    const box = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: box,
          type: 'fallback',
          parentId: pageId,
          sortKey: 'a0',
          props: {
            sourceSystem: 'notion',
            sourceType: 'callout',
            text: 'Ghi chú cũ',
            source: { id: 'n1', icon: '⚠️', color: 'red_background' },
          },
          content: null,
        },
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'paragraph',
          parentId: box,
          sortKey: 'a0',
          props: {},
          content: [{ type: 'text', text: 'bên trong', styles: {} }],
        },
      ],
    });
    // As an earlier version left it: no upgrade recorded.
    ws.sqlite.prepare("DELETE FROM meta WHERE key = 'fallback_upgrade_version'").run();
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await page.getByTestId('sidebar-link').filter({ hasText: 'Hộp' }).click();
    await expectMainPage(page, 'Hộp');
    const view = mainView(page);
    await expect(view.getByTestId('callout')).toHaveAttribute('data-callout-color', 'red');
    await expect(view.getByTestId('callout-icon')).toHaveText('⚠️');
    await expect(view.getByTestId('fallback-block')).toHaveCount(0);
    expect(await blocks(page)).toEqual(
      expect.arrayContaining(['0 callout ⚠️ Ghi chú cũ', '1 paragraph bên trong']),
    );
  } finally {
    await launched.close();
    launched = null;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
