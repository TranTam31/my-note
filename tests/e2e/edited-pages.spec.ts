// The Journal's Edited pages (PLAN.md P14.5, ARCHITECTURE.md §14.3): a switch for this device;
// under each day, one row per page edited that day with its path and counts, approximate before
// the history began; a click opens the page in the side peek with that day's changes tinted.
import { randomUUID } from 'node:crypto';
import { addDays, localDate, weekStartOf, type BlockChange } from '@mynote/model';
import { applyChanges, createPage, setUpWeek, type Workspace } from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { peekView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

const TODAY = localDate(new Date());
const THIS_WEEK = weekStartOf(TODAY);
/** A Thursday in last week: before the history began in these profiles. */
const OLD_DAY = addDays(THIS_WEEK, -4);
const YESTERDAY = addDays(TODAY, -1);
const at = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 10).getTime();
};

const paragraph = (
  id: string,
  parentId: string,
  text: string,
  sortKey: string,
): Extract<BlockChange, { op: 'upsert' }> => ({
  op: 'upsert',
  id,
  type: 'paragraph',
  parentId,
  sortKey,
  content: [{ type: 'text', text, styles: {} }],
  props: {},
});

const ids = { piano: '', changed: '', removed: '', added: '' };

/**
 * Music › 🎹 Piano practice, written yesterday and edited today (one block added, one changed,
 * one removed); Old notes, written last week before the history began.
 */
function profile(): string {
  return preparedProfile((ws: Workspace, starter: string) => {
    const save = (rootId: string, changes: BlockChange[], now: number, history = true) =>
      applyChanges(ws.db, { batchId: randomUUID(), rootId, changes }, { now, history });
    const music = createPage(ws.db, { parentId: starter, title: 'Music' }, { history: false }).page
      .id;
    ids.piano = createPage(
      ws.db,
      { parentId: music, title: 'Piano practice', icon: '🎹' },
      {
        now: at(YESTERDAY),
      },
    ).page.id;
    ids.changed = randomUUID();
    ids.removed = randomUUID();
    ids.added = randomUUID();
    save(
      ids.piano,
      [
        paragraph(ids.changed, ids.piano, 'Nocturne: right hand only', 'a0'),
        paragraph(ids.removed, ids.piano, 'Czerny no. 12', 'a1'),
      ],
      at(YESTERDAY),
    );
    save(
      ids.piano,
      [
        paragraph(ids.changed, ids.piano, 'Nocturne: hands together', 'a0'),
        { op: 'delete', id: ids.removed },
        paragraph(ids.added, ids.piano, 'Left hand rushes in the arpeggios', 'a2'),
      ],
      Date.now(),
    );
    const old = createPage(ws.db, { parentId: starter, title: 'Old notes' }, { history: false })
      .page.id;
    save(old, [paragraph(randomUUID(), old, 'From before', 'a0')], at(OLD_DAY), false);
    ws.sqlite
      .prepare(`UPDATE blocks SET created_at = ?, updated_at = ? WHERE id = ?`)
      .run(at(OLD_DAY), at(OLD_DAY), old);
    // The history began yesterday; last week is approximated.
    ws.sqlite.prepare(`UPDATE meta SET value = ? WHERE key = 'history_since'`).run(YESTERDAY);
    setUpWeek(ws.db, { weekStart: weekStartOf(OLD_DAY) });
  });
}

async function launch(userDataDir: string): Promise<Page> {
  launched = await launchApp({ userDataDir });
  const { page } = launched;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  return page;
}

const daySection = (page: Page, date: string) =>
  page.locator(`[data-testid="journal-day"][data-date="${date}"]`);
const rowsOf = (page: Page, date: string) =>
  daySection(page, date).locator('[data-testid="edited-page"]');

async function showJournal(page: Page): Promise<void> {
  await page.getByTestId('open-journal').click();
  await expect(daySection(page, TODAY).locator('.bn-inline-content').first()).toBeVisible();
}

const tint = (block: Locator) =>
  block.evaluate((el) => getComputedStyle(el.querySelector(':scope > .bn-block')!).backgroundColor);

test('Edited pages: rows under each day, approximate before the history, kept after a restart', async () => {
  const userDataDir = profile();
  let page = await launch(userDataDir);
  await showJournal(page);
  // Off by default.
  const toggle = page.getByTestId('journal-edited');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('edited-pages')).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const row = rowsOf(page, TODAY);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute('data-page-id', ids.piano);
  await expect(row).toContainText('🎹');
  await expect(row).toContainText('Piano practice');
  await expect(row).toContainText('Getting started › Music');
  await expect(row).toContainText('+1');
  await expect(row).toContainText('~1');
  await expect(row).toContainText('−1');
  await expect(daySection(page, TODAY).getByTestId('edited-pages')).not.toHaveAttribute(
    'data-approximate',
  );

  // Last week, before the history began: counted from created and edited times.
  await page.getByTestId('journal-previous-week').click();
  const oldDay = daySection(page, OLD_DAY);
  await expect(oldDay.getByTestId('edited-pages')).toHaveAttribute('data-approximate', 'true');
  await expect(oldDay.getByTestId('edited-pages')).toContainText('≈ approximate');
  await expect(rowsOf(page, OLD_DAY)).toContainText('Old notes');
  await page.getByTestId('journal-next-week').click();

  // One setting for this device: still on after a restart.
  await launched!.close();
  page = await launch(userDataDir);
  await showJournal(page);
  await expect(page.getByTestId('journal-edited')).toHaveAttribute('aria-pressed', 'true');
  await expect(rowsOf(page, TODAY)).toHaveCount(1);

  // Off hides every row.
  await page.getByTestId('journal-edited').click();
  await expect(page.getByTestId('edited-pages')).toHaveCount(0);
});

test('a row opens its page in the side peek with that day’s changes tinted', async () => {
  const page = await launch(profile());
  await showJournal(page);
  await page.getByTestId('journal-edited').click();
  await rowsOf(page, TODAY).click();

  const peek = peekView(page);
  await expect(peek.locator('.bn-inline-content').first()).toBeVisible();
  const bar = page.getByTestId('day-changes');
  await expect(bar).toHaveAttribute('data-day', TODAY);
  await expect(bar).toHaveAttribute('data-added', '1');
  await expect(bar).toHaveAttribute('data-changed', '1');
  await expect(bar).toHaveAttribute('data-removed', '1');

  const added = peek.locator(`.bn-block-outer[data-id="${ids.added}"]`);
  const changed = peek.locator(`.bn-block-outer[data-id="${ids.changed}"]`);
  const transparent = 'rgba(0, 0, 0, 0)';
  await expect.poll(() => tint(added)).not.toBe(transparent);
  await expect.poll(() => tint(changed)).not.toBe(transparent);
  expect(await tint(added)).not.toBe(await tint(changed));

  // Hovering the changed block shows its text before that day.
  await changed.locator('.bn-inline-content').hover();
  await expect(page.getByTestId('day-changes-before')).toContainText('Nocturne: right hand only');

  // ↑ ↓ step through the changes in the page's order.
  await page.getByRole('button', { name: 'Next change' }).click();
  await expect(page.getByTestId('day-changes-position')).toHaveText('1 of 2');
  await page.getByRole('button', { name: 'Next change' }).click();
  await expect(page.getByTestId('day-changes-position')).toHaveText('2 of 2');

  // The removed block is listed with its text.
  await page.getByTestId('day-changes-removed').click();
  await expect(page.getByTestId('day-changes-removed-list')).toContainText('Czerny no. 12');

  // × hides the tints.
  await page.getByRole('button', { name: 'Hide changes' }).click();
  await expect(bar).toHaveCount(0);
  await expect.poll(() => tint(added)).toBe(transparent);
});
