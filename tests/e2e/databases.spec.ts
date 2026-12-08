// Databases (PLAN.md P5): `/table view` and `/list view` (D1), Table and List over the same records,
// grouping, filters and layout switches (A12, D2–D4), records in the side peek (P5.5), schema
// editing (P5.2), widths saved per view, "Load more", and pages nested in records (D5).
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { keysBetween, type DatabaseProps } from '@mynote/model';
import {
  addRecord,
  applyChanges,
  createDatabase,
  queryDatabase,
  updateDatabase,
  type Workspace,
} from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, shownBlocks, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView, peekView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;
let profile: string | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
});

async function start(prepare?: (ws: Workspace, pageId: string) => void): Promise<Page> {
  if (prepare) profile = preparedProfile(prepare);
  launched = await launchApp(profile ? { userDataDir: profile } : {});
  await waitForWorkspace(launched.page);
  return launched.page;
}

async function restart(): Promise<Page> {
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  // Keep the profile: the next launch reuses it; `afterEach` removes it.
  if (!profile) profile = userDataDir;
  launched = await launchApp({ userDataDir });
  await waitForWorkspace(launched.page);
  return launched.page;
}

const text = (t: string) => [{ type: 'text', text: t, styles: {} }];

interface Seeded {
  databaseId: string;
  statusId: string;
  options: { todo: string; doing: string; done: string };
  records: Record<string, string>;
}

/** A database on the starter page with records Alpha, Beta and Gamma, each with a body. */
function seedDatabase(ws: Workspace, pageId: string, extra = 0): Seeded {
  const { database } = createDatabase(ws.db, { parentId: pageId, layout: 'table' });
  const props = database.props as DatabaseProps;
  updateDatabase(ws.db, { id: database.id, title: 'Tasks' });
  const status = props.properties.find((p) => p.type === 'status')!;
  const [todo, doing, done] = status.options!.map((o) => o.id) as [string, string, string];
  const records: Record<string, string> = {};
  for (const [title, value] of [
    ['Alpha', todo],
    ['Beta', doing],
    ['Gamma', todo],
  ] as const) {
    const { record } = addRecord(ws.db, {
      databaseId: database.id,
      title,
      values: { [status.id]: value },
    });
    records[title] = record.id;
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: record.id,
      changes: [
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'paragraph',
          parentId: record.id,
          sortKey: keysBetween(null, null, 1)[0]!,
          content: text(`Body of ${title}`),
          props: {},
        },
      ],
    });
  }
  for (let i = 0; i < extra; i += 1) {
    addRecord(ws.db, { databaseId: database.id, title: `Extra ${String(i).padStart(3, '0')}` });
  }
  return { databaseId: database.id, statusId: status.id, options: { todo, doing, done }, records };
}

function database(page: Page): Locator {
  return mainView(page).getByTestId('database').first();
}

async function rowTitles(db: Locator): Promise<string[]> {
  const rows = db.getByTestId('database-row');
  const count = await rows.count();
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    const input = row.getByTestId('record-title');
    out.push(
      (await input.count()) > 0
        ? await input.inputValue()
        : (
            (await row.getByTestId('record-open').locator('span').last().textContent()) ?? ''
          ).trim(),
    );
  }
  return out;
}

function row(db: Locator, title: string): Locator {
  return db
    .getByTestId('database-row')
    .filter({ has: db.page().locator(`input[value="${title}"], button:has-text("${title}")`) })
    .first();
}

/** Group keys in order, each with the titles of its records. */
function groups(db: Locator): Promise<[string, string[]][]> {
  return db.evaluate((root) => {
    const out: [string, string[]][] = [];
    for (const el of root.querySelectorAll<HTMLElement>(
      '[data-testid="database-group"], [data-testid="database-row"]',
    )) {
      if (el.dataset.testid === 'database-group') out.push([el.dataset.group ?? '', []]);
      else {
        const input = el.querySelector<HTMLInputElement>('[data-testid="record-title"]');
        const title =
          input?.value ??
          el.querySelector('[data-testid="record-open"] span:last-child')?.textContent?.trim() ??
          '';
        out.at(-1)?.[1].push(title);
      }
    }
    return out;
  });
}

/** Reads the database through the worker (what is stored), from the renderer. */
async function stored(page: Page, databaseId: string) {
  return page.evaluate(
    async (id) =>
      (
        await (
          window as unknown as {
            mynote: {
              call(
                op: 'databases.query',
                payload: object,
              ): Promise<{ value: ReturnType<typeof queryDatabase> }>;
            };
          }
        ).mynote.call('databases.query', { id, limit: 1000 })
      ).value,
    databaseId,
  );
}

/** Whether each record still exists and is live (a filter must never delete anything, D4). */
function recordsLive(page: Page, ids: string[]): Promise<boolean[]> {
  return page.evaluate(async (list) => {
    const bridge = (
      window as unknown as {
        mynote: { call(op: string, payload: object): Promise<{ ok: boolean; value: unknown }> };
      }
    ).mynote;
    return Promise.all(
      list.map(async (id) => {
        const answer = await bridge.call('records.get', { id });
        return answer.ok && answer.value !== null;
      }),
    );
  }, ids);
}

test('D1: /table is a simple table, /table view and /list view are databases', async () => {
  const page = await start();
  /** A new empty line after the page's first block, with the caret in it. */
  const newLine = async () => {
    await mainView(page)
      .locator('.bn-editor [data-node-type="blockOuter"]')
      .first()
      .locator('.bn-inline-content')
      .first()
      .click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
  };
  await newLine();
  await page.keyboard.type('/list view');
  await page.keyboard.press('Enter');
  await expect(mainView(page).getByTestId('database')).toHaveCount(1);
  await expect(database(page).getByTestId('database-list')).toBeVisible();

  await newLine();
  await page.keyboard.type('/table view');
  await page.keyboard.press('Enter');
  await expect(mainView(page).getByTestId('database')).toHaveCount(2);
  await expect(database(page).getByTestId('database-table')).toBeVisible();

  await newLine();
  await page.keyboard.type('/table');
  await expect(page.locator('.bn-suggestion-menu')).toContainText('Table view');
  await page.keyboard.press('Enter');
  await expect(mainView(page).locator('.bn-block-content[data-content-type="table"]')).toHaveCount(
    1,
  );
  await expect(mainView(page).getByTestId('database')).toHaveCount(2);

  // Typing in the database's title stays in the database, not in the editor.
  const title = database(page).getByTestId('database-title');
  await title.click();
  await page.keyboard.type('Reading list');
  await page.keyboard.press('Enter');
  await expect(title).toHaveValue('Reading list');
  // New records: one in the table, typed into its title cell.
  await database(page).getByTestId('database-new-row').click();
  const cell = database(page).getByTestId('record-title').first();
  await expect(cell).toBeFocused();
  await page.keyboard.type('First book');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect(cell).toHaveValue('First boo');
  await waitForSaved(page);

  const after = await restart();
  await expect(mainView(after).getByTestId('database')).toHaveCount(2);
  await expect(database(after).getByTestId('database-title')).toHaveValue('Reading list');
  expect(await rowTitles(database(after))).toEqual(['First boo']);
  // The records are not blocks of the page's editor.
  const blocks = await shownBlocks(after);
  expect(blocks.filter((b) => b.depth > 0)).toEqual([]);
});

test('A12: grouping, Status change regroups, filters hide without deleting, layouts share records', async () => {
  let seeded: Seeded | null = null;
  const page = await start((ws, pageId) => {
    seeded = seedDatabase(ws, pageId);
  });
  const s = seeded!;
  const db = database(page);
  await expect(db.getByTestId('database-row')).toHaveCount(3);
  expect(await rowTitles(db)).toEqual(['Alpha', 'Beta', 'Gamma']);
  await expect(db.getByTestId('filter-chip')).toHaveCount(0);

  // Group by Status.
  await db.getByTestId('database-group-button').click();
  await page.getByTestId('group-property').selectOption({ label: 'Status' });
  await page.keyboard.press('Escape');
  await expect(db.getByTestId('database-group')).toHaveCount(3);
  expect(await groups(db)).toEqual([
    [s.options.todo, ['Alpha', 'Gamma']],
    [s.options.doing, ['Beta']],
    [s.options.done, []],
  ]);

  // D3: Gamma's Status → Done moves it to the Done group; its body is untouched.
  await row(db, 'Gamma').getByTestId('record-value').first().click();
  await page.getByTestId('option-item').filter({ hasText: 'Done' }).click();
  await expect
    .poll(() => groups(db))
    .toEqual([
      [s.options.todo, ['Alpha']],
      [s.options.doing, ['Beta']],
      [s.options.done, ['Gamma']],
    ]);
  await row(db, 'Gamma').hover();
  await row(db, 'Gamma').getByTestId('record-open').click();
  await expect(peekView(page).getByTestId('page-title')).toHaveValue('Gamma');
  await expect(peekView(page).locator('.bn-editor')).toContainText('Body of Gamma');
  await expect(peekView(page).getByTestId('record-properties')).toContainText('Done');
  await page.getByTestId('peek-close').click();

  // D4: a filter hides records without deleting them; clearing it shows them again.
  await db.getByTestId('database-filter-button').click();
  await page.getByTestId('filter-add').click();
  await page.getByTestId('filter-property').selectOption({ label: 'Status' });
  await page.getByTestId('filter-operator').selectOption({ label: 'is not' });
  await page.getByTestId('filter-value').selectOption({ label: 'Done' });
  await page.keyboard.press('Escape');
  await expect(db.getByTestId('database-row')).toHaveCount(2);
  // The filter shows as a chip under the tabs.
  await expect(db.getByTestId('filter-chip')).toHaveText(['Status is not Done']);
  expect(await recordsLive(page, Object.values(s.records))).toEqual([true, true, true]);
  expect((await stored(page, s.databaseId)).total).toBe(2);

  // D2: Table → List → Table keeps the filter and the grouping.
  const tab = db.getByTestId('database-view-tab').first();
  await tab.click();
  await page.getByRole('menuitem', { name: 'Show as list' }).click();
  await expect(db.getByTestId('database-list')).toBeVisible();
  expect(await groups(db)).toEqual([
    [s.options.todo, ['Alpha']],
    [s.options.doing, ['Beta']],
    [s.options.done, []],
  ]);
  await tab.click();
  await page.getByRole('menuitem', { name: 'Show as table' }).click();
  await expect(db.getByTestId('database-table')).toBeVisible();
  await expect(db.getByTestId('database-filter-button')).toHaveText('Filter 1');
  await expect(db.getByTestId('database-group-button')).toHaveText('Group: Status');

  // A second view, a List, over the same records with its own settings.
  await db.getByTestId('database-view-add').click();
  await page.getByRole('menuitem', { name: 'List' }).click();
  await expect(db.getByTestId('database-view-tab')).toHaveCount(2);
  await expect(db.getByTestId('database-list')).toBeVisible();
  expect(await rowTitles(db)).toEqual(['Alpha', 'Beta', 'Gamma']);

  // Back on the first view, clear the filter: Gamma is back.
  await db.getByTestId('database-view-tab').first().click();
  await db.getByTestId('database-filter-button').click();
  await page.getByTestId('filter-remove').click();
  await page.keyboard.press('Escape');
  await expect(db.getByTestId('database-row')).toHaveCount(3);
  await expect(db.getByTestId('filter-chip')).toHaveCount(0);
  await expect.poll(async () => (await stored(page, s.databaseId)).total).toBe(3);

  const after = await restart();
  const reloaded = database(after);
  await expect(reloaded.getByTestId('database-group')).toHaveCount(3);
  expect(await groups(reloaded)).toEqual([
    [s.options.todo, ['Alpha']],
    [s.options.doing, ['Beta']],
    [s.options.done, ['Gamma']],
  ]);
});

test('P5.5: new records take group and filter values; records open in the side peek and go to the trash', async () => {
  let seeded: Seeded | null = null;
  const page = await start((ws, pageId) => {
    seeded = seedDatabase(ws, pageId);
    const props = queryDatabase(ws.db, { id: seeded.databaseId }).database;
    const view = props.views[0]!;
    updateDatabase(ws.db, {
      id: seeded.databaseId,
      views: [{ ...view, groupBy: seeded.statusId }],
    });
  });
  const s = seeded!;
  const db = database(page);
  await expect(db.getByTestId('database-group')).toHaveCount(3);

  // "+" in the Done group: the new record is Done.
  await db
    .locator(`[data-testid="database-group"][data-group="${s.options.done}"]`)
    .getByTestId('group-add')
    .click();
  await expect(db.getByTestId('record-title').and(page.locator(':focus'))).toHaveCount(1);
  await page.keyboard.type('Delta');
  await page.keyboard.press('Enter');
  await expect.poll(() => groups(db)).toContainEqual([s.options.done, ['Delta']]);

  // Properties in the side peek change the view.
  await row(db, 'Alpha').hover();
  await row(db, 'Alpha').getByTestId('record-open').click();
  const peek = peekView(page);
  await expect(peek.getByTestId('page-title')).toHaveValue('Alpha');
  await peek.getByTestId('record-value').first().click();
  await page.getByTestId('option-item').filter({ hasText: 'In progress' }).click();
  await expect.poll(() => groups(db)).toContainEqual([s.options.doing, ['Alpha', 'Beta']]);
  // Renaming the record in the peek renames its row.
  await peek.getByTestId('page-title').fill('Alpha renamed');
  await peek.getByTestId('page-title').press('Enter');
  await expect(row(db, 'Alpha renamed')).toBeVisible();
  await page.getByTestId('peek-close').click();

  // Delete moves the record to the trash; Restore brings it back with its values.
  await row(db, 'Beta').hover();
  await row(db, 'Beta').getByTestId('record-menu').click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  // Alpha renamed, Gamma and Delta stay; Beta's row is gone.
  await expect(row(db, 'Beta')).toHaveCount(0);
  await expect(db.getByTestId('database-row')).toHaveCount(3);
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect.poll(() => groups(db)).toContainEqual([s.options.doing, ['Alpha renamed', 'Beta']]);
});

test('P5.2: schema editing from the property menu and Properties panel; widths per view', async () => {
  let seeded: Seeded | null = null;
  const page = await start((ws, pageId) => {
    seeded = seedDatabase(ws, pageId);
  });
  const s = seeded!;
  const db = database(page);
  await expect(db.getByTestId('database-row')).toHaveCount(3);

  // A new Number property, renamed, filled in, then changed to Text.
  await db.getByTestId('database-properties-button').click();
  await page.getByTestId('property-add').click();
  await page.getByTestId('property-add-number').click();
  const name = page.getByTestId('property-name');
  await name.fill('Points');
  await name.press('Enter');
  await page.keyboard.press('Escape');
  await expect(db.getByTestId('database-column')).toHaveCount(3);
  await expect(db.getByTestId('database-column').nth(2)).toHaveText('Points');
  const points = row(db, 'Alpha').getByTestId('record-value').nth(1);
  await points.click();
  await page.keyboard.type('12,5');
  await page.keyboard.press('Enter');
  await expect(points).toHaveValue('12.5');

  // Sorting by the column header.
  await db.getByTestId('database-column').nth(2).getByRole('button').click();
  await page.getByTestId('property-sort-desc').click();
  expect(await rowTitles(db)).toEqual(['Alpha', 'Beta', 'Gamma']);
  await db.getByTestId('database-column').nth(2).getByRole('button').click();
  await page.getByTestId('property-type').selectOption({ label: 'Text' });
  await page.keyboard.press('Escape');
  await expect(row(db, 'Alpha').getByTestId('record-value').nth(1)).toHaveValue('12.5');

  // A select property gets an option made from the cell's picker.
  await db.getByTestId('database-properties-button').click();
  await page.getByTestId('property-add').click();
  await page.getByTestId('property-add-select').click();
  await page.getByTestId('property-name').fill('Area');
  await page.getByTestId('property-name').press('Enter');
  await page.keyboard.press('Escape');
  await row(db, 'Beta').getByTestId('record-value').nth(2).click();
  await page.getByTestId('option-search').fill('Work');
  await page.getByTestId('option-search').press('Enter');
  await expect(row(db, 'Beta').getByTestId('record-value').nth(2)).toHaveText('Work');

  // Hide Status in this view, then delete the Points property.
  await db.getByTestId('database-column').nth(1).getByRole('button').click();
  await page.getByTestId('property-hide').click();
  await expect(db.getByTestId('database-column')).toHaveText(['Name', 'Points', 'Area']);
  await db.getByTestId('database-column').nth(1).getByRole('button').click();
  await page.getByTestId('property-delete').click();
  await page.getByTestId('property-delete').click();
  await expect(db.getByTestId('database-column')).toHaveText(['Name', 'Area']);

  // Resizing a column saves its width in this view only.
  const handle = db.getByTestId('column-resizer').first();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(async () => (await stored(page, s.databaseId)).database.views[0]!.columns[0]!.width)
    .toBeGreaterThan(340);
  await endUndoStep(page);
  const saved = (await stored(page, s.databaseId)).database;
  expect(saved.properties.map((p) => [p.name, p.type])).toEqual([
    ['Name', 'title'],
    ['Status', 'status'],
    ['Area', 'select'],
  ]);
  expect(saved.views[0]!.columns.find((c) => c.propertyId === s.statusId)!.visible).toBe(false);
});

test('Load more pages a large view; a database duplicates with its records; D5 nesting', async () => {
  let seeded: Seeded | null = null;
  const page = await start((ws, pageId) => {
    seeded = seedDatabase(ws, pageId, 60);
  });
  const s = seeded!;
  const db = database(page);
  await expect(db.getByTestId('database-row')).toHaveCount(50);
  await db.getByTestId('database-load-more').click();
  await expect(db.getByTestId('database-row')).toHaveCount(63);
  await expect(db.getByTestId('database-load-more')).toHaveCount(0);

  // Duplicate from the block handle: a copy titled "Tasks (1)" with the same records.
  const outer = mainView(page).locator(`.bn-block-outer[data-id="${s.databaseId}"]`).first();
  // BlockNote hides the block handle while the block's top is scrolled out of view.
  await mainView(page).evaluate((element) => (element.scrollTop = 0));
  await outer.getByTestId('database-title').hover();
  await page.locator('.bn-side-menu [draggable="true"]').click();
  await page.getByTestId('block-duplicate').click();
  await expect(mainView(page).getByTestId('database')).toHaveCount(2);
  const copy = mainView(page).getByTestId('database').nth(1);
  await expect(copy.getByTestId('database-title')).toHaveValue('Tasks (1)');
  await expect(copy.getByTestId('database-row')).toHaveCount(50);
  expect((await stored(page, (await copy.getAttribute('data-database-id'))!)).total).toBe(63);

  // D5: a page inside a record inside the database inside the page.
  await row(db, 'Alpha').hover();
  await row(db, 'Alpha').getByTestId('record-open').click();
  const peek = peekView(page);
  await expect(peek.getByTestId('page-title')).toHaveValue('Alpha');
  await peek
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .last()
    .locator('.bn-inline-content')
    .click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/page');
  await page.keyboard.press('Enter');
  // The new subpage opens in the main view.
  await expect(mainView(page).getByTestId('page-title')).toHaveValue('');
  await mainView(page).getByTestId('page-title').fill('Inside a record');
  await mainView(page).getByTestId('page-title').press('Enter');
  const crumbs = page.getByTestId('view-bar').getByTestId('breadcrumb');
  await expect(crumbs).toContainText('Getting started');
  await expect(crumbs).toContainText('Tasks');
  await expect(crumbs).toContainText('Alpha');
  // The database's crumb opens its page at the database.
  await crumbs.getByRole('button', { name: 'Tasks' }).click();
  await expect(mainView(page).getByTestId('page-title')).toHaveValue('Getting started');
  await expect(database(page)).toBeVisible();

  await waitForSaved(page);
});
