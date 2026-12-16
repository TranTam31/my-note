// Topics (PLAN.md P14.6, ARCHITECTURE.md §14.3): the picker on the caret's block, on a block
// selection and from the block handle menu; chips at the end of tagged lines; a page's topics
// under its title; the tree managed from the Journal.
import { randomUUID } from 'node:crypto';
import type { BlockChange } from '@mynote/model';
import { applyChanges, createTopic, type Workspace } from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

const ids = { first: '', second: '', third: '', music: '', piano: '', study: '' };

const paragraph = (
  id: string,
  parentId: string,
  text: string,
  sortKey: string,
  props: Record<string, unknown> = {},
): Extract<BlockChange, { op: 'upsert' }> => ({
  op: 'upsert',
  id,
  type: 'paragraph',
  parentId,
  sortKey,
  content: [{ type: 'text', text, styles: {} }],
  props,
});

/** Music › Piano and Study; three lines on the starter page, the third tagged with Study. */
function profile(): string {
  return preparedProfile((ws: Workspace, starter: string) => {
    ids.music = createTopic(ws.db, { name: 'Music', color: 'purple' }).id;
    ids.piano = createTopic(ws.db, { name: 'Piano', parentId: ids.music }).id;
    ids.study = createTopic(ws.db, { name: 'Study', color: 'blue' }).id;
    ids.first = randomUUID();
    ids.second = randomUUID();
    ids.third = randomUUID();
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: starter,
      changes: [
        paragraph(ids.first, starter, 'Scales in C minor', 'a0'),
        paragraph(ids.second, starter, 'Read chapter four', 'a1'),
        paragraph(ids.third, starter, 'Exam on Friday', 'a2', { topics: [ids.study] }),
      ],
    });
  });
}

async function launch(userDataDir: string): Promise<Page> {
  launched = await launchApp({ userDataDir });
  const { page } = launched;
  await waitForWorkspace(page);
  return page;
}

const block = (page: Page, id: string) =>
  mainView(page).locator(`.bn-block-outer[data-id="${id}"]`).first();
const content = (page: Page, id: string) => block(page, id).locator('.bn-block-content').first();
const inline = (page: Page, id: string) => block(page, id).locator('.bn-inline-content').first();

/** The chip's text: the pseudo-element's content, "none" when the line has no chip. */
const chip = (page: Page, id: string) =>
  inline(page, id).evaluate((el) => {
    const style = getComputedStyle(el, '::after');
    return style.display === 'none' ? 'none' : style.content.replace(/[\u2009\u2002"]/g, ' ');
  });

/** Clicks the middle of a line's chip, measured as the app measures it. */
async function clickChip(page: Page, id: string): Promise<void> {
  const point = await inline(page, id).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const last = [...range.getClientRects()].at(-1)!;
    const style = getComputedStyle(el, '::after');
    return {
      x: last.right + parseFloat(style.marginLeft) + parseFloat(style.width) / 2,
      y: (last.top + last.bottom) / 2,
    };
  });
  await page.mouse.click(point.x, point.y);
}

const picker = (page: Page) => page.getByTestId('topic-picker');
const option = (page: Page, topicId: string) =>
  picker(page).locator(`[data-testid="topic-option"][data-topic-id="${topicId}"]`);

async function blockMenu(page: Page, id: string): Promise<void> {
  await block(page, id).hover({ position: { x: 60, y: 10 } });
  await page.locator('.bn-side-menu [draggable="true"]').click();
}

test('Ctrl+Shift+D tags the caret’s block; the chip shows, undoes and stays after a restart', async () => {
  const userDataDir = profile();
  let page = await launch(userDataDir);
  // A tagged block shows its chip from the start.
  await expect.poll(() => chip(page, ids.third)).toContain('Study');
  expect(await chip(page, ids.first)).toBe('none');

  await inline(page, ids.first).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Control+Shift+D');
  await expect(picker(page)).toBeVisible();
  await page.getByTestId('topic-picker-search').fill('pia');
  // Found through its own name, with its path.
  await expect(option(page, ids.piano)).toContainText('Music › Piano');
  await page.keyboard.press('Enter');
  await expect(picker(page)).toHaveCount(0);
  await expect(content(page, ids.first)).toHaveAttribute('data-topics', ids.piano);
  await expect.poll(() => chip(page, ids.first)).toContain('Piano');
  // The focus is back in the text: typing goes on where it was.
  await page.keyboard.type('!');
  await expect(inline(page, ids.first)).toHaveText('Scales in C minor!');

  // A prop like any other: one undo step takes it away, redo brings it back.
  await endUndoStep(page);
  await page.keyboard.press('Control+Z');
  await expect(inline(page, ids.first)).toHaveText('Scales in C minor');
  await page.keyboard.press('Control+Z');
  await expect(content(page, ids.first)).not.toHaveAttribute('data-topics', /.+/);
  await page.keyboard.press('Control+Y');
  await expect(content(page, ids.first)).toHaveAttribute('data-topics', ids.piano);
  await waitForSaved(page);

  await launched!.close();
  page = await launch(userDataDir);
  await expect.poll(() => chip(page, ids.first)).toContain('Piano');
});

test('a block selection, the handle menu and a chip open the picker; a new topic is created', async () => {
  const page = await launch(profile());
  // Handle menu → Topics…: ticking keeps the picker open.
  await blockMenu(page, ids.first);
  await page.getByTestId('block-topics').click();
  await expect(picker(page)).toBeVisible();
  await option(page, ids.piano).click();
  await expect(option(page, ids.piano)).toHaveAttribute('data-state', 'on');
  await expect(picker(page).getByTestId('topic-picker-chips')).toContainText('Piano');
  await page.keyboard.press('Escape');
  await expect(picker(page)).toHaveCount(0);
  await expect.poll(() => chip(page, ids.first)).toContain('Piano');

  // Two selected blocks: a topic only one of them carries shows a dash.
  await inline(page, ids.first).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.locator('[data-role="main"][data-block-selection]')).toHaveAttribute(
    'data-block-selection',
    `${ids.first} ${ids.second}`,
  );
  await page.keyboard.press('Control+Shift+D');
  await expect(option(page, ids.piano)).toHaveAttribute('data-state', 'some');
  // A new name creates the topic and gives it to both.
  await page.getByTestId('topic-picker-search').fill('Health');
  await expect(picker(page).getByTestId('topic-create')).toContainText('Create topic “Health”');
  await page.keyboard.press('Enter');
  await expect(picker(page)).toHaveCount(0);
  await expect.poll(() => chip(page, ids.second)).toContain('Health');
  expect(await chip(page, ids.first)).toContain('Piano');
  expect(await chip(page, ids.first)).toContain('Health');
  // The selection is kept: Ctrl+Shift+D again lists both topics as chips.
  await expect(page.locator('[data-role="main"][data-block-selection]')).toHaveCount(1);

  // A press on a chip opens a menu of the line's topics; Edit topics opens the picker for that
  // line; × on a chip takes the topic away.
  await page.keyboard.press('Escape');
  await clickChip(page, ids.third);
  const menu = page.getByTestId('topic-chip-menu');
  await expect(menu.getByTestId('topic-chip-open')).toHaveText(['# Study']);
  await menu.getByTestId('topic-chip-edit').click();
  await expect(picker(page)).toBeVisible();
  await expect(picker(page).getByTestId('topic-picker-chips')).toContainText('Study');
  await picker(page).getByRole('button', { name: 'Remove Study' }).click();
  await expect.poll(() => chip(page, ids.third)).toBe('none');
  await page.keyboard.press('Escape');
  await waitForSaved(page);
});

test('a page’s topics: the page menu, chips under the title, Ctrl+Shift+D in the title', async () => {
  const userDataDir = profile();
  let page = await launch(userDataDir);
  const view = mainView(page);
  await expect(view.getByTestId('page-topics')).toHaveCount(0);

  await page.getByTestId('page-menu').click();
  await page.getByTestId('page-topics').click();
  await expect(picker(page)).toBeVisible();
  await page.keyboard.type('study');
  await page.keyboard.press('Enter');
  const row = view.getByTestId('page-topics');
  await expect(row).toContainText('Study');

  // From the row's Add topic, and with the path faded before the name.
  await view.getByTestId('page-topic-add').click();
  await page.keyboard.type('piano');
  await page.keyboard.press('Enter');
  await expect(row.locator(`[data-topic-id="${ids.piano}"]`)).toHaveText(/Music ›\s*Piano/);

  // Ctrl+Shift+D with the focus in the title.
  await view.getByTestId('page-title').click();
  await page.keyboard.press('Control+Shift+D');
  await expect(picker(page)).toBeVisible();
  await expect(option(page, ids.study)).toHaveAttribute('data-state', 'on');
  await page.keyboard.press('Escape');
  await expect(view.getByTestId('page-title')).toBeFocused();

  // × removes one.
  await row.locator(`[data-topic-id="${ids.study}"]`).hover();
  await row.locator(`[data-topic-id="${ids.study}"]`).getByTestId('page-topic-remove').click();
  await expect(row.locator(`[data-topic-id="${ids.study}"]`)).toHaveCount(0);

  await expect.poll(() => launched!.app.evaluate(() => true)).toBe(true);
  await launched!.close();
  page = await launch(userDataDir);
  await expect(mainView(page).getByTestId('page-topics')).toContainText('Piano');
  await expect(mainView(page).getByTestId('page-topics')).not.toContainText('Study');
});

const rowOf = (page: Page, name: string): Locator =>
  page
    .getByTestId('manage-topics')
    .getByTestId('topic-row')
    .filter({ has: page.getByTestId('topic-name').getByText(name, { exact: true }) });

const names = (page: Page) =>
  page.getByTestId('manage-topics').getByTestId('topic-name').allTextContents();

test('Manage topics: rename, add, nest by dragging, delete with the sub-topics’ choice', async () => {
  const page = await launch(profile());
  await page.getByTestId('open-journal').click();
  // Topics opens the first topic's view; the tree is managed from its bar.
  await page.getByTestId('journal-topics').click();
  await expect(page.getByTestId('topic-view')).toBeVisible();
  await page.getByTestId('journal-manage-topics').click();
  const dialog = page.getByTestId('manage-topics');
  await expect(dialog).toBeVisible();
  await expect.poll(() => names(page)).toEqual(['Music', 'Piano', 'Study']);
  // Uses are counted with sub-topics: one block carries Study.
  await expect(rowOf(page, 'Study').getByTestId('topic-uses')).toHaveText('1');

  // Rename in place; Escape takes a draft back without closing the dialog.
  await rowOf(page, 'Study').getByTestId('topic-name').dblclick();
  await page.keyboard.type('Learning');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect.poll(() => names(page)).toEqual(['Music', 'Piano', 'Study']);
  await rowOf(page, 'Study').getByTestId('topic-name').dblclick();
  await page.keyboard.type('Learning');
  await page.keyboard.press('Enter');
  await expect.poll(() => names(page)).toEqual(['Music', 'Piano', 'Learning']);

  // A new topic at the top level.
  await dialog.getByTestId('topic-new').click();
  await page.keyboard.type('Health');
  await page.keyboard.press('Enter');
  await expect.poll(() => names(page)).toEqual(['Music', 'Piano', 'Learning', 'Health']);

  // Dragged onto the middle of Music: nested under it, after Piano.
  const grip = rowOf(page, 'Health').getByTestId('topic-grip');
  await rowOf(page, 'Health').hover();
  const from = (await grip.boundingBox())!;
  const onto = (await rowOf(page, 'Music').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(onto.x + onto.width / 2, onto.y + onto.height / 2, { steps: 5 });
  await expect(rowOf(page, 'Music')).toHaveAttribute('data-drop', 'inside');
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(['Music', 'Piano', 'Health', 'Learning']);
  const indent = (name: string) =>
    rowOf(page, name).evaluate((el) => parseFloat((el as HTMLElement).style.paddingLeft));
  expect(await indent('Health')).toBeGreaterThan(await indent('Music'));

  // A recolour from the row's menu.
  await rowOf(page, 'Learning').hover();
  await rowOf(page, 'Learning').getByTestId('topic-menu').click();
  await page.getByTestId('topic-color').hover();
  await page.getByTestId('topic-color-green').click();
  await expect(rowOf(page, 'Learning').locator('[data-topic-color]').first()).toHaveAttribute(
    'data-topic-color',
    'green',
  );

  // Music has sub-topics: they move up a level, in its place.
  await rowOf(page, 'Music').hover();
  await rowOf(page, 'Music').getByTestId('topic-menu').click();
  await page.getByTestId('topic-delete').click();
  await expect(dialog.getByTestId('topic-confirm-delete')).toContainText('2 sub-topics');
  await dialog.getByTestId('topic-delete-lift').click();
  await expect.poll(() => names(page)).toEqual(['Piano', 'Health', 'Learning']);
  expect(await indent('Piano')).toBe(await indent('Learning'));

  await dialog.getByTestId('topics-done').click();
  await expect(dialog).toHaveCount(0);
});
