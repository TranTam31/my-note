// The Journal view (PLAN.md P14.3): one week at a time, reached with ‹ ›, Ctrl+Alt+arrows and the
// month button's panel; a week's own title; Today (button and Ctrl+J) with the caret in today; and
// Journal tabs that come back at their week after a restart, named by the month they show.
import { randomUUID } from 'node:crypto';
import {
  addDays,
  keysBetween,
  localDate,
  monthKey,
  monthLabel,
  weekMonth,
  weekStartOf,
  type BlockChange,
} from '@mynote/model';
import { applyChanges, setUpWeek, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForSaved } from './helpers/editor';
import { goToWeek } from './helpers/journal';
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

test('one week at a time: ‹ › and Ctrl+Alt+arrows step through weeks, each a step in history', async () => {
  const page = await launch(withWeeks([weeksBack(2), weeksBack(20)]));
  await showJournal(page);
  // Only the current week, under its month's name; there is no later week.
  await expect(page.locator('[data-testid="journal-week"]')).toHaveCount(1);
  const { year, month } = weekMonth(THIS_WEEK);
  await expect(page.getByTestId('journal-month')).toHaveText(monthLabel(year, month));
  await expect(page.getByTestId('journal-next-week')).toBeDisabled();

  // Last week was skipped: it says so and offers to write in it.
  await page.getByTestId('journal-previous-week').click();
  await expect(page.locator('[data-testid="journal-week"]')).toHaveCount(0);
  await expect(
    page.locator(`[data-testid="journal-skipped"][data-week-start="${weeksBack(1)}"]`),
  ).toBeVisible();
  await page.getByTestId('journal-previous-week').click();
  await expect(weekSection(page, weeksBack(2))).toContainText(`${weeksBack(2)} line 1`);
  const back2 = weekMonth(weeksBack(2));
  await expect(page.getByTestId('journal-month')).toHaveText(monthLabel(back2.year, back2.month));

  // Ctrl+Alt+→ is the next week; Back returns to the week before it.
  await page.keyboard.press('Control+Alt+ArrowRight');
  await expect(
    page.locator(`[data-testid="journal-skipped"][data-week-start="${weeksBack(1)}"]`),
  ).toBeVisible();
  await page.getByTestId('history-back').click();
  await expect(weekSection(page, weeksBack(2))).toBeVisible();

  // The oldest week is as far back as ‹ goes.
  await goToWeek(page, weeksBack(20));
  await expect(weekSection(page, weeksBack(20))).toContainText(`${weeksBack(20)} line 1`);
  await expect(page.getByTestId('journal-previous-week')).toBeDisabled();

  // Write in this week: the skipped week is set up, the caret in its own first block.
  await goToWeek(page, weeksBack(1));
  await page.getByTestId('journal-write-week').click();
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
  await expect(page.getByTestId('journal-skipped')).toHaveCount(0);
  await expect(week.getByTestId('journal-day')).toHaveCount(7);
  await waitForSaved(page);
});

test("the month button lists the Journal's months and a month's weeks with their first lines", async () => {
  const page = await launch(withWeeks([weeksBack(2), weeksBack(20)]));
  await showJournal(page);
  await page.getByTestId('journal-month-button').click();
  const chooser = page.getByTestId('week-chooser');
  // Every month from the oldest week's to the current one, the shown month chosen.
  const first = weekMonth(weeksBack(20));
  const last = weekMonth(THIS_WEEK);
  const months = (last.year - first.year) * 12 + last.month - first.month + 1;
  await expect(chooser.getByTestId('chooser-month')).toHaveCount(months);
  await expect(
    chooser.locator('[data-testid="chooser-month"][aria-selected="true"]'),
  ).toHaveAttribute('data-month', monthKey(last.year, last.month));
  await expect(
    chooser.locator(`[data-testid="chooser-week"][data-week-start="${THIS_WEEK}"]`),
  ).toHaveAttribute('aria-current', 'true');

  // Another month: its weeks, a written one with its first line and count, a skipped one faded.
  const back2 = weekMonth(weeksBack(2));
  await chooser
    .locator(`[data-testid="chooser-month"][data-month="${monthKey(back2.year, back2.month)}"]`)
    .click();
  const written = chooser.locator(
    `[data-testid="chooser-week"][data-week-start="${weeksBack(2)}"]`,
  );
  await expect(written).toContainText(`${weeksBack(2)} line 1`);
  await expect(written).toContainText('6 blocks');
  // Nobody wrote in the month ten weeks back: every week of it says so.
  const empty = weekMonth(weeksBack(10));
  await chooser
    .locator(`[data-testid="chooser-month"][data-month="${monthKey(empty.year, empty.month)}"]`)
    .click();
  const skipped = chooser.locator(
    `[data-testid="chooser-week"][data-week-start="${weeksBack(10)}"]`,
  );
  await expect(skipped).toHaveAttribute('data-blank', 'true');
  await expect(skipped).toContainText('Nothing written');

  // Escape closes the panel; a week chosen in it opens and closes it.
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await goToWeek(page, weeksBack(20));
  await expect(weekSection(page, weeksBack(20))).toBeVisible();

  // The month view has the same button and steps between the Journal's months.
  await page.getByTestId('journal-mode-month').click();
  const view = page.getByTestId('journal-month-view');
  await expect(view.getByTestId('read-title')).toHaveText(monthLabel(first.year, first.month));
  await expect(view.getByTestId('read-previous')).toBeDisabled();
  await view.getByTestId('read-next').click();
  const after =
    first.month === 12 ? monthLabel(first.year + 1, 1) : monthLabel(first.year, first.month + 1);
  await expect(view.getByTestId('read-title')).toHaveText(after);
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(view.getByTestId('read-title')).toHaveText(monthLabel(first.year, first.month));
  await view.getByTestId('journal-month-button').click();
  await page
    .getByTestId('month-chooser')
    .locator(`[data-testid="chooser-month"][data-month="${monthKey(last.year, last.month)}"]`)
    .click();
  await expect(view.getByTestId('read-title')).toHaveText(monthLabel(last.year, last.month));
  await expect(view.getByTestId('read-next')).toBeDisabled();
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

  // The Today button, from an older week.
  await goToWeek(page, weeksBack(3));
  await expect(weekSection(page, weeksBack(3))).toHaveAttribute('data-live', 'true');
  await page.getByTestId('journal-today').click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeFocused();
  await page.keyboard.type('!');
  await expect(todayLine(page).filter({ hasText: 'practised today again!' })).toHaveCount(1);
  await waitForSaved(page);
});

test('a Journal tab comes back at the week it showed, named by its month; another starts at the current week', async () => {
  const back = [1, 2, 3, 4, 5, 6, 7].map(weeksBack);
  const profile = withWeeks(back);
  let page = await launch(profile);
  await showJournal(page);
  const target = weeksBack(5);
  await goToWeek(page, target);
  await expect(weekSection(page, target)).toHaveAttribute('data-live', 'true');
  // Scrolled a little into it, then left to settle (the position is saved after a pause).
  await page.mouse.move(400, 400);
  await page.mouse.wheel(0, 120);
  const { year, month } = weekMonth(target);
  await expect(activeTab(page)).toHaveAttribute('title', `Journal · ${monthLabel(year, month)}`);
  await page.waitForTimeout(400);
  const before = await weekOffset(page, target);

  // Another Journal tab, opened with a middle click, starts at the current week.
  await page.getByTestId('open-journal').click({ button: 'middle' });
  await expect(tabs(page)).toHaveCount(2);

  await launched!.close();
  launched = null;
  page = await launch(profile);
  await expect(weekSection(page, target)).toBeVisible();
  await expect(page.locator('[data-testid="journal-week"]')).toHaveCount(1);
  await expect
    .poll(async () => Math.abs((await weekOffset(page, target)) - before))
    .toBeLessThan(4);
  await expect(activeTab(page)).toHaveAttribute('title', `Journal · ${monthLabel(year, month)}`);

  await tabs(page).nth(1).click();
  await expect(weekSection(page, THIS_WEEK)).toBeVisible();
  await expect(activeTab(page)).toHaveAttribute('title', 'Journal');
});
