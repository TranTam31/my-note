// The Journal view (PLAN.md P14.3): weeks under year and month headings, a week's own title,
// Today (button and Ctrl+J) with the caret in today, and Journal tabs that come back where they
// were after a restart, named by the month they show.
import { randomUUID } from 'node:crypto';
import {
  addDays,
  keysBetween,
  localDate,
  monthLabel,
  weekMonth,
  weekStartOf,
  type BlockChange,
} from '@mynote/model';
import { applyChanges, setUpWeek, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForSaved } from './helpers/editor';
import { preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

const TODAY = localDate(new Date());
const THIS_WEEK = weekStartOf(TODAY);
/** Mondays going back from this week. */
const weeksBack = (n: number) => addDays(THIS_WEEK, -7 * n);

/** A profile with these weeks set up, each with a line of text on its top block. */
function withWeeks(weekStarts: string[]): string {
  return preparedProfile((ws: Workspace) => {
    for (const weekStart of weekStarts) {
      const { week } = setUpWeek(ws.db, { weekStart });
      // Before the set-up's first block, so the days stay after them.
      const first = ws.sqlite
        .prepare<[string], { sort_key: string }>(
          `SELECT sort_key FROM blocks WHERE parent_id = ? ORDER BY sort_key LIMIT 1`,
        )
        .get(week.id)!.sort_key;
      const changes: BlockChange[] = keysBetween(null, first, 6).map((sortKey, i) => ({
        op: 'upsert',
        id: randomUUID(),
        type: 'paragraph',
        parentId: week.id,
        sortKey,
        content: [{ type: 'text', text: `${weekStart} line ${i + 1}`, styles: {} }],
        props: {},
      }));
      applyChanges(ws.db, { batchId: randomUUID(), rootId: week.id, changes });
    }
  });
}

async function launch(profile?: string): Promise<Page> {
  launched = await launchApp(profile ? { userDataDir: profile } : {});
  const { page } = launched;
  // A restored Journal tab shows several week editors at once.
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('.bn-editor[contenteditable="true"]').first()).toBeVisible();
  return page;
}

const weekSection = (page: Page, weekStart: string) =>
  page.locator(`[data-testid="journal-week"][data-week-start="${weekStart}"]`);

async function showJournal(page: Page): Promise<void> {
  await page.getByTestId('open-journal').click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
}

/** Where the week's top is from the top of the view, in pixels. */
function weekOffset(page: Page, weekStart: string): Promise<number> {
  return page.evaluate((start) => {
    const scroller = document.querySelector('[data-testid="main-view"]')!;
    const section = scroller.querySelector(`[data-week-start="${start}"]`)!;
    return section.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  }, weekStart);
}

const todayLine = (page: Page) =>
  page.locator(`[data-testid="journal-day"][data-date="${TODAY}"] .bn-inline-content`);

const tabs = (page: Page) => page.getByTestId('tab');
const activeTab = (page: Page) => page.locator('[data-testid="tab"][aria-selected="true"]');

test('weeks sit under month headings, newest first, with a line for each week skipped', async () => {
  const page = await launch(withWeeks([weeksBack(2), weeksBack(20)]));
  await showJournal(page);
  const order = await page
    .locator('[data-testid="journal-week"], [data-testid="journal-skipped"]')
    .evaluateAll((rows) =>
      rows.map((r) => `${r.getAttribute('data-testid')}:${r.getAttribute('data-week-start')}`),
    );
  // Last week was skipped: a line of its own; weeks 3–19 back, one line for the run.
  expect(order).toEqual([
    `journal-week:${THIS_WEEK}`,
    `journal-skipped:${weeksBack(1)}`,
    `journal-week:${weeksBack(2)}`,
    `journal-skipped:${weeksBack(3)}`,
    `journal-week:${weeksBack(20)}`,
  ]);
  await expect(
    page.locator(`[data-testid="journal-skipped"][data-week-start="${weeksBack(3)}"]`),
  ).toHaveAttribute('data-weeks', '17');
  const months = [THIS_WEEK, weeksBack(1), weeksBack(2), weeksBack(3), weeksBack(20)]
    .map((w) => weekMonth(w))
    .map((m) => monthLabel(m.year, m.month));
  const headings = months.filter((m, i) => m !== months[i - 1]);
  await expect(page.getByTestId('journal-month')).toHaveText(headings);

  // Write in this week: the skipped week is set up, the caret in its own first block.
  await page
    .locator(`[data-testid="journal-skipped"][data-week-start="${weeksBack(1)}"]`)
    .getByTestId('journal-write-week')
    .click();
  const week = weekSection(page, weeksBack(1));
  // The caret is in that week's editor (a hidden window reports no focus after a click).
  await expect
    .poll(() =>
      page.evaluate(() =>
        getSelection()
          ?.anchorNode?.parentElement?.closest('[data-week-start]')
          ?.getAttribute('data-week-start'),
      ),
    )
    .toBe(weeksBack(1));
  await page.keyboard.type('catching up');
  await expect(week.locator('.bn-inline-content').first()).toHaveText('catching up');
  await expect(
    page.locator(`[data-testid="journal-skipped"][data-week-start="${weeksBack(1)}"]`),
  ).toHaveCount(0);
  await expect(week.getByTestId('journal-day')).toHaveCount(7);
  await waitForSaved(page);
});

test("a week's own title is typed beside its heading, kept, and Escape takes it back", async () => {
  const profile = withWeeks([]);
  let page = await launch(profile);
  await showJournal(page);
  const title = weekSection(page, THIS_WEEK).getByTestId('week-title');
  await title.click();
  await page.keyboard.type('Recital week');
  await page.keyboard.press('Enter');
  await expect(title).not.toBeFocused();
  await expect(title).toHaveValue('Recital week');
  // A change taken back with Escape is not saved.
  await title.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await page.keyboard.press('Escape');
  // Shown from the stored week: the first title was saved.
  await expect(title).toHaveValue('Recital week');

  await launched!.close();
  launched = null;
  page = await launch(profile);
  await expect(weekSection(page, THIS_WEEK).getByTestId('week-title')).toHaveValue('Recital week');
});

test('Ctrl+J opens the Journal at today with the caret there, then goes back to that tab', async () => {
  const page = await launch(withWeeks([weeksBack(1), weeksBack(2), weeksBack(3)]));
  await expect(tabs(page)).toHaveCount(1);
  await page.keyboard.press('Control+j');
  await expect(tabs(page)).toHaveCount(2);
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeFocused();
  await page.keyboard.type('practised today');
  await expect(todayLine(page).filter({ hasText: 'practised today' })).toHaveCount(1);
  await waitForSaved(page);

  // From another tab, Ctrl+J goes back to the Journal tab instead of opening one.
  await page.keyboard.press('Control+1');
  await expect(page.locator('[data-testid="journal-week"]')).toHaveCount(0);
  await page.keyboard.press('Control+j');
  await expect(tabs(page)).toHaveCount(2);
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeFocused();
  await page.keyboard.type(' again');
  await expect(todayLine(page).filter({ hasText: 'practised today again' })).toHaveCount(1);

  // The Today button, from an older week further down.
  await weekSection(page, weeksBack(3)).scrollIntoViewIfNeeded();
  await expect(weekSection(page, weeksBack(3))).toHaveAttribute('data-live', 'true');
  await page.getByTestId('journal-today').click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeFocused();
  await page.keyboard.type('!');
  await expect(todayLine(page).filter({ hasText: 'practised today again!' })).toHaveCount(1);
  await waitForSaved(page);
});

test('a Journal tab comes back at the week it showed, named by its month; another starts at the top', async () => {
  const back = [1, 2, 3, 4, 5, 6, 7].map(weeksBack);
  const profile = withWeeks(back);
  let page = await launch(profile);
  await showJournal(page);
  const target = weeksBack(5);
  await page.evaluate((start) => {
    document.querySelector(`[data-week-start="${start}"]`)!.scrollIntoView({ block: 'start' });
  }, target);
  await expect(weekSection(page, target)).toHaveAttribute('data-live', 'true');
  // Scrolled a little into it, then left to settle (the position is saved after a pause).
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 120);
  const { year, month } = weekMonth(target);
  await expect(activeTab(page)).toHaveAttribute('title', `Journal · ${monthLabel(year, month)}`);
  await expect.poll(() => weekOffset(page, target)).toBeLessThan(0);
  await page.waitForTimeout(400);
  const before = await weekOffset(page, target);

  // Another Journal tab, opened with a middle click, starts at the current week.
  await page.getByTestId('open-journal').click({ button: 'middle' });
  await expect(tabs(page)).toHaveCount(2);

  await launched!.close();
  launched = null;
  page = await launch(profile);
  await expect(weekSection(page, target)).toBeVisible();
  await expect
    .poll(async () => Math.abs((await weekOffset(page, target)) - before))
    .toBeLessThan(4);
  await expect(activeTab(page)).toHaveAttribute('title', `Journal · ${monthLabel(year, month)}`);

  await tabs(page).nth(1).click();
  await expect(weekSection(page, THIS_WEEK)).toBeVisible();
  await expect.poll(() => weekOffset(page, THIS_WEEK)).toBeGreaterThan(0);
  await expect(activeTab(page)).toHaveAttribute('title', 'Journal');
});
