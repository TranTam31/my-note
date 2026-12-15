// The Journal's week editor (PLAN.md P14.1): a week opens in an editor rooted at it, its days are
// layout blocks holding ordinary blocks, and editing across days keeps every day where it is,
// saves, and comes back after a restart. No pages in the Journal (P14.2): its menus offer none,
// and a page pasted or dropped into it becomes a mention.
import { randomUUID } from 'node:crypto';
import { keysBetween, localDate, weekDays, weekStartOf, type BlockChange } from '@mynote/model';
import { applyChanges, setUpWeek, type Workspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { addPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

const THIS_WEEK = weekStartOf(localDate(new Date()));
const [MON, TUE, WED] = weekDays(THIS_WEEK) as [string, string, string];

interface Layout {
  /** The week's own blocks, above and between the days. */
  week: string[];
  /** Each day's blocks by date, children in braces. */
  days: Record<string, string[]>;
}

/** The current week as the editor shows it. */
function weekLayout(page: Page): Promise<Layout> {
  return page.evaluate((weekStart) => {
    const week = document.querySelector(
      `[data-testid="journal-week"][data-week-start="${weekStart}"]`,
    )!;
    const sel = '.bn-block-outer, [data-node-type="journalDay"]';
    const editor = week.querySelector('.bn-editor')!;
    const kids = (holder: Element | null) =>
      [...(holder ?? editor).querySelectorAll(sel)].filter(
        (e) => (e.parentElement?.closest(sel) ?? null) === holder,
      );
    const describe = (e: Element): string => {
      const own = [...e.querySelectorAll('.bn-inline-content')].find(
        (c) => c.closest('.bn-block-outer') === e,
      );
      const text = own?.textContent ?? '';
      const inner = kids(e);
      return inner.length ? `${text} {${inner.map(describe).join(', ')}}` : text;
    };
    const days: Record<string, string[]> = {};
    const own: string[] = [];
    for (const node of kids(null)) {
      if (node.getAttribute('data-node-type') === 'journalDay') {
        const frame = node.matches('[data-testid="journal-day"]')
          ? node
          : node.querySelector('[data-testid="journal-day"]')!;
        days[frame.getAttribute('data-date')!] = kids(node).map(describe);
      } else own.push(describe(node));
    }
    return { week: own, days };
  }, THIS_WEEK);
}

/** The days that hold something other than one empty block. */
async function written(page: Page): Promise<Layout> {
  const layout = await weekLayout(page);
  const days = Object.fromEntries(
    Object.entries(layout.days).filter(([, blocks]) => blocks.join('') !== ''),
  );
  return { week: layout.week.filter((t) => t !== ''), days };
}

const block = (page: Page, text: string) =>
  page
    .locator('[data-testid="journal-week"] .bn-block-outer')
    .filter({ has: page.locator(`.bn-inline-content:text-is("${text}")`) })
    .last();

const line = (page: Page, text: string) => block(page, text).locator('.bn-inline-content').first();

async function caretAt(page: Page, text: string, where: 'Home' | 'End'): Promise<void> {
  await line(page, text).click();
  await page.keyboard.press(where);
}

const dayCount = (page: Page) =>
  page.locator(`[data-week-start="${THIS_WEEK}"] [data-testid="journal-day"]`);

/** The selected blocks of the week's editor, by their own text, in order. */
function selected(page: Page): Promise<string[]> {
  return page.evaluate((weekStart) => {
    const week = document.querySelector(`[data-week-start="${weekStart}"]`)!;
    const editor = week.querySelector('[data-role="main"]')!;
    const ids = (editor.getAttribute('data-block-selection') ?? '').split(' ').filter(Boolean);
    return ids.map((id) => {
      const found = editor.querySelector(`[data-id="${id}"]`);
      const own = found
        ? [...found.querySelectorAll('.bn-inline-content')].find(
            (c) => c.closest('.bn-block-outer') === found,
          )
        : null;
      return own?.textContent ?? '?';
    });
  }, THIS_WEEK);
}

/** A profile whose current week is set up, with these texts in its days (one block each). */
function weekWith(
  texts: Record<string, string[]>,
  more?: (ws: Workspace, starterPageId: string) => void,
): string {
  return preparedProfile((ws: Workspace, starterPageId: string) => {
    more?.(ws, starterPageId);
    const { week } = setUpWeek(ws.db, { weekStart: THIS_WEEK });
    const days = ws.sqlite
      .prepare<[string], { id: string; props: string }>(
        `SELECT id, props FROM blocks WHERE parent_id = ? AND type = 'journalDay'`,
      )
      .all(week.id);
    const changes: BlockChange[] = [];
    for (const [date, lines] of Object.entries(texts)) {
      const day = days.find((d) => (JSON.parse(d.props) as { date: string }).date === date)!;
      // The set-up's empty block goes; the texts take its place.
      ws.sqlite
        .prepare(`UPDATE blocks SET deleted_at = 1 WHERE parent_id = ? AND type = 'paragraph'`)
        .run(day.id);
      keysBetween(null, null, lines.length).forEach((sortKey, i) =>
        changes.push({
          op: 'upsert',
          id: randomUUID(),
          type: 'paragraph',
          parentId: day.id,
          sortKey,
          content: [{ type: 'text', text: lines[i]!, styles: {} }],
          props: {},
        }),
      );
    }
    applyChanges(ws.db, { batchId: randomUUID(), rootId: week.id, changes });
  });
}

async function openJournal(profile?: string): Promise<Page> {
  launched = await launchApp(profile ? { userDataDir: profile } : {});
  const { page } = launched;
  await waitForWorkspace(page);
  await showJournal(page);
  return page;
}

async function showJournal(page: Page): Promise<void> {
  await page.getByTestId('open-journal').click();
  await expect(
    page.locator(`[data-testid="journal-week"][data-week-start="${THIS_WEEK}"] .bn-editor`),
  ).toBeVisible();
  await expect(dayCount(page)).toHaveCount(7);
}

/** Mentions of this page in the current week. */
const mentionsOf = (page: Page, id: string) =>
  page.locator(`[data-week-start="${THIS_WEEK}"] [data-testid="mention"][data-target-id="${id}"]`);

test('the Journal opens on the current week, set up with seven days', async () => {
  const page = await openJournal();
  const dates = await dayCount(page).evaluateAll((days) =>
    days.map((d) => d.getAttribute('data-date')),
  );
  expect(dates).toEqual(weekDays(THIS_WEEK));
  await expect(page.getByTestId('breadcrumb')).toHaveText('Journal');
  expect(await written(page)).toEqual({ week: [], days: {} });
});

test('typing, Enter and Backspace stay in the day, and a restart finds them there', async () => {
  const profile = weekWith({});
  let page = await openJournal(profile);

  await page
    .locator(`[data-testid="journal-day"][data-date="${MON}"] .bn-inline-content`)
    .first()
    .click();
  await page.keyboard.type('scales');
  await page.keyboard.press('Enter');
  await page.keyboard.type('arpeggios');
  await waitForSaved(page);
  expect((await written(page)).days).toEqual({ [MON]: ['scales', 'arpeggios'] });

  // Backspace at the start of a day's first block does nothing: merging into the day above
  // would move the writing to another date.
  await caretAt(page, 'scales', 'Home');
  await page.keyboard.press('Backspace');
  await endUndoStep(page);
  expect((await written(page)).days).toEqual({ [MON]: ['scales', 'arpeggios'] });
  // Inside a day it merges as usual.
  await caretAt(page, 'arpeggios', 'Home');
  await page.keyboard.press('Backspace');
  expect((await written(page)).days).toEqual({ [MON]: ['scalesarpeggios'] });
  // Delete at the end of a day's last block does not pull the next day's block in.
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await endUndoStep(page);
  expect((await written(page)).days).toEqual({ [MON]: ['scalesarpeggios'] });
  await expect(dayCount(page)).toHaveCount(7);
  await waitForSaved(page);

  await launched!.close();
  launched = null;
  page = await openJournal(profile);
  expect(await written(page)).toEqual({ week: [], days: { [MON]: ['scalesarpeggios'] } });
});

test("deleting a day's last block keeps the day; undo brings the block back", async () => {
  const profile = weekWith({ [TUE]: ['only'] });
  let page = await openJournal(profile);
  await line(page, 'only').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => selected(page)).toEqual(['only']);
  await page.keyboard.press('Delete');
  await expect(dayCount(page)).toHaveCount(7);
  expect((await weekLayout(page)).days[TUE]).toEqual(['']);
  await waitForSaved(page);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await weekLayout(page)).days[TUE]).toEqual(['only']);
  await endUndoStep(page);
  // Select-all and Delete empties every day but keeps them all.
  await line(page, 'only').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(dayCount(page)).toHaveCount(7);
  expect(await written(page)).toEqual({ week: [], days: {} });
  await waitForSaved(page);

  await launched!.close();
  launched = null;
  page = await openJournal(profile);
  await expect(dayCount(page)).toHaveCount(7);
  expect(await written(page)).toEqual({ week: [], days: {} });
});

test('Tab nests a block inside its day, Shift+Tab brings it back; neither leaves the day', async () => {
  const page = await openJournal(weekWith({ [MON]: ['parent', 'child'] }));
  await caretAt(page, 'child', 'End');
  await page.keyboard.press('Tab');
  expect((await written(page)).days).toEqual({ [MON]: ['parent {child}'] });
  await page.keyboard.press('Shift+Tab');
  expect((await written(page)).days).toEqual({ [MON]: ['parent', 'child'] });
  // On a day's top-level block, Shift+Tab does not move it out to the week.
  await page.keyboard.press('Shift+Tab');
  await endUndoStep(page);
  const after = await written(page);
  expect(after.week).toEqual([]);
  expect(after.days).toEqual({ [MON]: ['parent', 'child'] });
  await waitForSaved(page);
});

test('blocks selected in two days are deleted from both; both days stay', async () => {
  const page = await openJournal(weekWith({ [MON]: ['a1', 'a2'], [TUE]: ['b1'] }));
  await line(page, 'a2').click({ modifiers: ['Alt', 'Shift'] });
  await line(page, 'b1').click({ modifiers: ['Alt', 'Shift'] });
  await expect.poll(() => selected(page)).toEqual(['a2', 'b1']);
  await page.keyboard.press('Delete');
  await expect(dayCount(page)).toHaveCount(7);
  expect((await written(page)).days).toEqual({ [MON]: ['a1'] });
  expect((await weekLayout(page)).days[TUE]).toEqual(['']);
  await waitForSaved(page);
});

test('a block dragged by its handle moves to another day', async () => {
  const page = await openJournal(weekWith({ [MON]: ['move me', 'stay'], [WED]: ['there'] }));
  const handle = page.locator('.bn-side-menu [draggable="true"]');
  await expect
    .poll(async () => {
      await line(page, 'move me').hover({ position: { x: 4, y: 6 } });
      const [h, b] = [await handle.boundingBox(), await line(page, 'move me').boundingBox()];
      return !!h && !!b && Math.abs(h.y + h.height / 2 - (b.y + b.height / 2)) < b.height;
    })
    .toBe(true);
  const from = (await handle.boundingBox())!;
  const to = (await block(page, 'there').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 2, { steps: 14 });
  await page.mouse.up();
  expect((await written(page)).days).toEqual({ [MON]: ['stay'], [WED]: ['there', 'move me'] });
  await expect(dayCount(page)).toHaveCount(7);
  await waitForSaved(page);
});

test('blocks copied from one day and pasted in another land in that day', async () => {
  const page = await openJournal(weekWith({ [MON]: ['one', 'two'], [TUE]: ['start'] }));
  await line(page, 'one').click({ modifiers: ['Alt', 'Shift'] });
  await line(page, 'two').click({ modifiers: ['Alt', 'Shift'] });
  await expect.poll(() => selected(page)).toEqual(['one', 'two']);
  await page.keyboard.press('Control+c');
  await caretAt(page, 'start', 'End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  await expect
    .poll(async () => (await written(page)).days)
    .toEqual({ [MON]: ['one', 'two'], [TUE]: ['start', 'one', 'two'] });
  await expect(dayCount(page)).toHaveCount(7);
  await waitForSaved(page);
});

test("the Journal's slash menu and Turn into offer no Page or Database", async () => {
  const page = await openJournal(weekWith({ [MON]: ['start'] }));
  await caretAt(page, 'start', 'End');
  await page.keyboard.press('Enter');
  const menu = page.locator('.bn-suggestion-menu');
  await page.keyboard.type('/page');
  await expect(menu).toContainText('Link to page');
  await expect(menu.getByText('Page', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('/view');
  await expect(menu.getByText('Table view', { exact: true })).toHaveCount(0);
  await expect(menu.getByText('List view', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await line(page, 'start').hover();
  await page.locator('.bn-side-menu [draggable="true"]').click();
  await page.getByTestId('turn-into').hover();
  await expect(page.getByTestId('turn-into-heading1')).toBeVisible();
  await expect(page.getByTestId('turn-into-page')).toHaveCount(0);
});

test('a page copied or cut into a day becomes a mention; a cut page stays where it was', async () => {
  let pageId = '';
  const profile = weekWith({ [MON]: ['start'] }, (ws, starter) => {
    pageId = addPage(ws, starter, 'Reading list');
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  const pageBlock = mainView(page).locator(`[data-testid="page-block"][data-page-id="${pageId}"]`);
  const takeBlock = async (key: string) => {
    await pageBlock.hover();
    await page.locator('.bn-side-menu [draggable="true"]').click({ modifiers: ['Shift'] });
    await page.keyboard.press(key);
  };

  // Copied: the page stays in its page, the day gets a mention of it.
  await takeBlock('Control+c');
  await showJournal(page);
  await caretAt(page, 'start', 'End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  await expect(mentionsOf(page, pageId)).toHaveCount(1);
  await expect(mentionsOf(page, pageId)).toContainText('Reading list');
  await waitForSaved(page);

  // Cut: the mention again, and the page goes back where it was instead of to the trash.
  await page.getByTestId('history-back').click();
  await expect(pageBlock).toBeVisible();
  await takeBlock('Control+x');
  await expect(pageBlock).toHaveCount(0);
  await showJournal(page);
  await caretAt(page, 'start', 'End');
  await page.keyboard.press('Control+v');
  await expect(mentionsOf(page, pageId)).toHaveCount(2);
  expect((await written(page)).days[MON]).toEqual(['start', '📄Reading list', '📄Reading list']);
  await waitForSaved(page);
  await page.getByTestId('history-back').click();
  await expect(pageBlock).toBeVisible();
});

test('a page dropped from the sidebar onto a day becomes a mention there', async () => {
  let pageId = '';
  const page = await openJournal(
    weekWith({ [MON]: ['start'], [TUE]: ['other'] }, (ws) => {
      pageId = addPage(ws, ws.rootId, 'Reading list');
    }),
  );
  await sidebarRow(page, 'Reading list').dragTo(line(page, 'start'));
  await expect(mentionsOf(page, pageId)).toHaveCount(1);
  expect((await written(page)).days).toEqual({
    [MON]: ['start', '📄Reading list'],
    [TUE]: ['other'],
  });
  await waitForSaved(page);
  // The page itself has not moved.
  await expect(sidebarRow(page, 'Reading list')).toBeVisible();
});

/** The week's days by date, in the order the editor shows them. */
const dayOrder = (page: Page) =>
  page
    .locator(`[data-week-start="${THIS_WEEK}"] [data-testid="journal-day"]`)
    .evaluateAll((days) => days.map((d) => d.getAttribute('data-date')));

test('a day has no handle, and dragging from beside its date never moves the day', async () => {
  const page = await openJournal(weekWith({ [MON]: ['first'], [WED]: ['inside'] }));
  const menu = page.locator('.bn-side-menu');
  await line(page, 'inside').hover();
  await expect(menu).toBeVisible();
  // Whatever handle shows beside a date belongs to a block in the day, not the day.
  const label = page
    .locator(`[data-week-start="${THIS_WEEK}"] [data-testid="journal-day"][data-date="${WED}"]`)
    .locator('time');
  await label.hover();
  const handle = page.locator('.bn-side-menu [draggable="true"]');
  if (await handle.isVisible()) {
    const from = (await handle.boundingBox())!;
    const to = (await line(page, 'first').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y - 30, { steps: 8 });
    await page.mouse.up();
  }
  await expect.poll(() => dayOrder(page)).toEqual(weekDays(THIS_WEEK));
  await expect(dayCount(page)).toHaveCount(7);
});

test('a week stored with days out of order and no block of its own is put right when opened', async () => {
  const profile = preparedProfile((ws: Workspace) => {
    const { week } = setUpWeek(ws.db, { weekStart: THIS_WEEK });
    const rows = ws.sqlite
      .prepare<[string], { id: string; type: string; sort_key: string; props: string }>(
        `SELECT id, type, sort_key, props FROM blocks WHERE parent_id = ? ORDER BY sort_key`,
      )
      .all(week.id);
    // The week's own block goes, and Wednesday changes places with Monday.
    ws.sqlite.prepare(`UPDATE blocks SET deleted_at = 1 WHERE id = ?`).run(rows[0]!.id);
    const day = (date: string) => rows.find((r) => r.props.includes(date))!;
    const update = ws.sqlite.prepare(`UPDATE blocks SET sort_key = ? WHERE id = ?`);
    update.run(day(WED).sort_key, day(MON).id);
    update.run(day(MON).sort_key, day(WED).id);
  });
  let page = await openJournal(profile);
  // Put right as soon as the week opens, before anything is clicked.
  await expect.poll(() => dayOrder(page)).toEqual(weekDays(THIS_WEEK));
  await page
    .locator(`[data-testid="journal-day"][data-date="${TUE}"] .bn-inline-content`)
    .first()
    .click();
  await expect.poll(() => dayOrder(page)).toEqual(weekDays(THIS_WEEK));
  expect((await weekLayout(page)).week).toEqual(['']);
  await page.keyboard.type('kept');
  await waitForSaved(page);

  await launched!.close();
  launched = null;
  page = await openJournal(profile);
  expect(await dayOrder(page)).toEqual(weekDays(THIS_WEEK));
  expect(await written(page)).toEqual({ week: [], days: { [TUE]: ['kept'] } });
});
