// The Journal's read-only views (PLAN.md P14.7, ARCHITECTURE.md §14.3): the month and year views
// drawn without editors, the topic view with its filters and sources, and the ways in (the
// Journal's bar, a chip's menu, a page's topics). Dates are relative to today, so the weeks
// shown are this week's.
import { randomUUID } from 'node:crypto';
import {
  isoWeek,
  keysBetween,
  localDate,
  monthLabel,
  weekMonth,
  weekStartOf,
  type BlockChange,
} from '@mynote/model';
import {
  applyChanges,
  createPage,
  createTopic,
  setUpWeek,
  updatePage,
  type Workspace,
} from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { mainView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

const TODAY = localDate(new Date());
const THIS_WEEK = weekStartOf(TODAY);
const ids = { music: '', piano: '', weekItem: '', lesson: '', untagged: '', practice: '' };
const ids2 = { inPage: '', mention: '' };

const paragraph = (
  id: string,
  parentId: string,
  sortKey: string,
  content: unknown[],
  props: Record<string, unknown> = {},
): BlockChange => ({ op: 'upsert', id, type: 'paragraph', parentId, sortKey, content, props });

const text = (value: string) => [{ type: 'text', text: value, styles: {} }];

/** Keys after a parent's last child. */
function keysAfter(ws: Workspace, parentId: string, n: number): string[] {
  const last = ws.sqlite
    .prepare<[string], { sort_key: string }>(
      'SELECT sort_key FROM blocks WHERE parent_id = ? ORDER BY sort_key DESC LIMIT 1',
    )
    .get(parentId)?.sort_key;
  return keysBetween(last ?? null, null, n);
}

/**
 * Music › Piano; this week with a week-level item tagged Music, a line tagged Piano and an
 * untagged one on Monday, and a line that mentions a page tagged Piano; that page holds a tagged
 * block of its own.
 */
function profile(): string {
  return preparedProfile((ws: Workspace, starter: string) => {
    ids.music = createTopic(ws.db, { name: 'Music', color: 'purple' }).id;
    ids.piano = createTopic(ws.db, { name: 'Piano', parentId: ids.music }).id;
    const { week } = setUpWeek(ws.db, { weekStart: THIS_WEEK });
    const day = ws.sqlite
      .prepare<[string, string], { id: string }>(
        `SELECT id FROM blocks WHERE parent_id = ? AND type = 'journalDay'
         AND json_extract(props, '$.date') = ?`,
      )
      .get(week.id, THIS_WEEK)!.id;
    ids.practice = createPage(ws.db, { parentId: ws.rootId, title: 'Piano practice' }).page.id;
    updatePage(ws.db, { id: ids.practice, topics: [ids.piano] });
    ids.weekItem = randomUUID();
    ids.lesson = randomUUID();
    ids.untagged = randomUUID();
    ids2.mention = randomUUID();
    const [top] = keysBetween(
      null,
      ws.sqlite
        .prepare<[string], { sort_key: string }>(
          'SELECT sort_key FROM blocks WHERE parent_id = ? ORDER BY sort_key LIMIT 1',
        )
        .get(week.id)!.sort_key,
      1,
    );
    const [k1, k2, k3] = keysAfter(ws, day, 3);
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: week.id,
      changes: [
        paragraph(ids.weekItem, week.id, top!, text('Practice plan for the month'), {
          topics: [ids.music],
        }),
        paragraph(ids.lesson, day, k1!, text('First lesson with the new teacher'), {
          topics: [ids.piano],
        }),
        paragraph(ids.untagged, day, k2!, text('Long call home')),
        paragraph(ids2.mention, day, k3!, [
          ...text('Booked lessons, see '),
          { type: 'mention', targetId: ids.practice },
        ]),
      ],
    });
    ids2.inPage = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: starter,
      changes: [
        paragraph(ids2.inPage, starter, keysAfter(ws, starter, 1)[0]!, text('Left hand rushes'), {
          topics: [ids.piano],
        }),
      ],
    });
  });
}

/** `editor: false` when the restored tab shows a read-only view, which has none. */
async function launch(userDataDir: string, { editor = true } = {}): Promise<Page> {
  launched = await launchApp({ userDataDir });
  const { page } = launched;
  if (editor) await waitForWorkspace(page);
  else await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  return page;
}

const activeTab = (page: Page) => page.locator('[data-testid="tab"][aria-selected="true"]');
const weekSection = (page: Page, weekStart: string) =>
  page.locator(`[data-testid="journal-week"][data-week-start="${weekStart}"]`);

async function openJournal(page: Page): Promise<void> {
  await page.getByTestId('open-journal').click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
}

test('the month view reads the month’s weeks without editors; a day opens its week', async () => {
  const page = await launch(profile());
  await openJournal(page);
  await page.getByTestId('journal-mode-month').click();
  const view = page.getByTestId('journal-month-view');
  const { year, month } = weekMonth(THIS_WEEK);
  await expect(view.getByTestId('read-title')).toHaveText(monthLabel(year, month));
  await expect(activeTab(page)).toHaveAttribute('title', `Journal · ${monthLabel(year, month)}`);
  const card = view.locator(`[data-testid="month-week"][data-week-start="${THIS_WEEK}"]`);
  // The week's own block, drawn without an editor, with its topic.
  await expect(card.getByTestId('month-week-items')).toContainText('Practice plan for the month');
  await expect(card.getByTestId('static-topic-chip')).toHaveText('Music');
  await expect(view.locator('.bn-editor')).toHaveCount(0);
  // Monday's line: its blocks' text, and how many.
  const monday = card.locator(`[data-testid="month-day"][data-date="${THIS_WEEK}"]`);
  await expect(monday).toContainText('First lesson with the new teacher · Long call home');
  await expect(monday).toContainText('3');

  // A day opens the weeks at its week; Back returns to the month.
  await monday.click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
  await expect(page.getByTestId('journal-mode-weeks')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('history-back').click();
  await expect(view.getByTestId('read-title')).toHaveText(monthLabel(year, month));

  // The Journal begins this month: the arrows have nowhere to go, the list holds one month.
  await expect(view.getByTestId('read-previous')).toBeDisabled();
  await expect(view.getByTestId('read-next')).toBeDisabled();
  await view.getByTestId('journal-month-button').click();
  await expect(page.getByTestId('month-chooser').getByTestId('chooser-month')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('month-chooser')).toHaveCount(0);
  // Back goes to the weeks the month was opened from.
  await page.getByTestId('history-back').click();
  await expect(page.getByTestId('journal-mode-weeks')).toHaveAttribute('aria-pressed', 'true');
  // From another mode, the sidebar's Journal goes back to the weeks.
  await page.getByTestId('journal-mode-year').click();
  await expect(page.getByTestId('journal-year-view')).toBeVisible();
  await page.getByTestId('open-journal').click();
  await expect(page.getByTestId('journal-mode-weeks')).toHaveAttribute('aria-pressed', 'true');
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
});

test('the year view counts each day; a day opens its week and a month its month', async () => {
  const page = await launch(profile());
  await openJournal(page);
  await page.getByTestId('journal-mode-year').click();
  const view = page.getByTestId('journal-year-view');
  const year = isoWeek(THIS_WEEK).year;
  await expect(view.getByTestId('read-title')).toHaveText(String(year));
  await expect(view.getByTestId('year-stats')).toContainText('1weeks written');
  await expect(view.getByTestId('year-stats')).toContainText('4Journal blocks');
  await expect(view.getByTestId('year-stats')).toContainText('2topics used');
  const cell = view.locator(`[data-testid="year-day"][data-date="${THIS_WEEK}"]`);
  await expect(cell).toHaveAttribute('data-level', '4');
  // Edited pages: the page created and tagged today counts.
  await view.getByTestId('year-pages').click();
  await expect(view.locator(`[data-testid="year-day"][data-date="${TODAY}"]`)).not.toHaveAttribute(
    'data-level',
    '0',
  );

  await cell.click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
  await page.getByTestId('history-back').click();
  const { month } = weekMonth(THIS_WEEK);
  await view
    .locator(`[data-testid="year-month"][data-month="${year}-${String(month).padStart(2, '0')}"]`)
    .click();
  await expect(page.getByTestId('journal-month-view')).toBeVisible();
});

const items = (page: Page) => page.getByTestId('topic-view').getByTestId('topic-item');

test('the topic view gathers Journal blocks, blocks in pages, page activity and mentions', async () => {
  const profileDir = profile();
  let page = await launch(profileDir);
  await openJournal(page);
  // Topics opens the first topic, Music, with its sub-topic Piano.
  await page.getByTestId('journal-topics').click();
  const view = page.getByTestId('topic-view');
  await expect(view.getByTestId('read-title')).toHaveText('# Music');
  await expect(activeTab(page)).toHaveAttribute('title', '# Music');
  await expect(page.getByTestId('breadcrumb')).toContainText('Topics');
  await expect(view.getByTestId('topic-summary')).toContainText('1 sub-topic');
  const week = view.locator(`[data-testid="topic-week"][data-week-start="${THIS_WEEK}"]`);
  await expect(week).toBeVisible();
  // The week's own item first, then the day's, a block in a page, the activity, the mention.
  await expect(items(page).first()).toHaveAttribute('data-block-id', ids.weekItem);
  await expect(items(page).first()).toContainText('Week');
  await expect(view.locator(`[data-block-id="${ids.lesson}"]`)).toContainText('Piano');
  await expect(view.locator(`[data-block-id="${ids.untagged}"]`)).toHaveCount(0);
  await expect(view.locator(`[data-block-id="${ids2.inPage}"]`)).toContainText(
    'in Getting started',
  );
  await expect(view.getByTestId('topic-activity')).toContainText('Piano practice');
  await expect(view.locator(`[data-block-id="${ids2.mention}"]`)).toContainText(
    'Not tagged: mentions Piano practice',
  );
  await expect(view.locator('.bn-editor')).toHaveCount(0);

  // This level only: Music's own item.
  await view.getByTestId('topic-only').click();
  await expect(items(page)).toHaveCount(1);
  await view.getByTestId('topic-with-sub').click();
  await expect(view.locator(`[data-block-id="${ids.lesson}"]`)).toBeVisible();
  // A source switched off keeps its count.
  await view.getByTestId('topic-source-mentions').click();
  await expect(view.getByTestId('topic-source-mentions')).toHaveAttribute('aria-pressed', 'false');
  await expect(view.getByTestId('topic-source-mentions')).toContainText('1');
  await expect(view.locator(`[data-block-id="${ids2.mention}"]`)).toHaveCount(0);

  // The topic tree on the left: Piano.
  await view.locator(`[data-testid="topic-nav-row"][data-topic-id="${ids.piano}"]`).click();
  await expect(view.getByTestId('read-title')).toHaveText('# Music › Piano');
  await expect(activeTab(page)).toHaveAttribute('title', '# Music › Piano');

  // The tab keeps its topic and filters across a restart.
  await view.getByTestId('topic-only').click();
  await expect(view.getByTestId('topic-only')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1200);
  await launched!.close();
  launched = null;
  page = await launch(profileDir, { editor: false });
  const again = page.getByTestId('topic-view');
  await expect(again.getByTestId('read-title')).toHaveText('# Music › Piano');
  await expect(again.getByTestId('topic-only')).toHaveAttribute('aria-pressed', 'true');

  // Open week goes to the weeks at that week.
  await again
    .locator(`[data-testid="topic-week"][data-week-start="${THIS_WEEK}"]`)
    .getByTestId('topic-open-week')
    .click();
  await expect(weekSection(page, THIS_WEEK).locator('.bn-editor')).toBeVisible();
});

test('a block’s chip and a page’s topics open the topic view', async () => {
  const page = await launch(profile());
  // The starter page: its tagged line's chip opens a menu with the topic's view.
  const inline = mainView(page)
    .locator(`.bn-block-outer[data-id="${ids2.inPage}"] .bn-inline-content`)
    .first();
  await expect(inline).toBeVisible();
  const point = await inline.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const last = rects.at(-1)!;
    const style = getComputedStyle(el, '::after');
    const left = last.right + parseFloat(style.marginLeft || '0');
    return { x: left + parseFloat(style.width) / 2, y: (last.top + last.bottom) / 2 };
  });
  await page.mouse.click(point.x, point.y);
  const menu = page.getByTestId('topic-chip-menu');
  await expect(menu.getByTestId('topic-chip-open')).toHaveText(['# Music › Piano']);
  await menu.getByTestId('topic-chip-open').click();
  await expect(page.getByTestId('topic-view').getByTestId('read-title')).toHaveText(
    '# Music › Piano',
  );
  await page.getByTestId('history-back').click();

  // A page's topic under its title opens the same view.
  await page.getByTestId('sidebar').getByText('Piano practice').click();
  await mainView(page).getByTestId('page-topic-open').click();
  await expect(page.getByTestId('topic-view').getByTestId('read-title')).toHaveText(
    '# Music › Piano',
  );
});
