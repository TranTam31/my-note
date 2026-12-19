// Chips and the term view (PLAN.md P15.6, ARCHITECTURE.md §14.6, design/english.html states 3, 5,
// 6 and 7): a study page's chip row lists its own terms in the order collected, faded without a
// meaning and folded past two lines; hovering shows the term's card; a click opens the term in the
// side peek (Ctrl+click: a tab); the chip menu sets the status, removes the term from the page and
// deletes it with Undo. The term view renames (refusing another term's key), sets the meaning,
// goes to a place, keeps a deleted line's sentence, and writes its note only once typed.
import { join } from 'node:path';
import type { TermProps } from '@mynote/model';
import {
  addRecord,
  applyChanges,
  collectTerm,
  createPage,
  findTermByKey,
  openWorkspace,
  setUpStudy,
  updateTerm,
  type Workspace,
} from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { STORE_MIGRATIONS } from '../helpers/temp-dir';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

interface Seeded {
  profile: string;
  /** The block of "I wind down with a book." on Habits and sleep. */
  windDownBlock: string;
}

/**
 * A study with two cluster pages under the record "Daily life": "Habits and sleep", where
 * "sleep in" (no meaning) then "wind down" (a meaning, learning) were collected, and "Mornings",
 * where "wind down" was met too, in a line deleted since. `extra` more terms go on Habits and
 * sleep after them.
 */
function seed(extra = 0): Seeded {
  let windDownBlock = '';
  const profile = preparedProfile((ws: Workspace) => {
    const { topicsId } = setUpStudy(ws.db);
    const topic = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    const habits = createPage(ws.db, { parentId: topic.record.id, title: 'Habits and sleep' });
    const mornings = createPage(ws.db, { parentId: topic.record.id, title: 'Mornings' });
    const write = (pageId: string, texts: string[]) => {
      const ids = texts.map(() => crypto.randomUUID());
      applyChanges(ws.db, {
        batchId: crypto.randomUUID(),
        rootId: pageId,
        changes: texts.map((text, i) => ({
          op: 'upsert' as const,
          id: ids[i]!,
          type: 'paragraph',
          parentId: pageId,
          sortKey: `a${i}`,
          content: [{ type: 'text' as const, text, styles: {} }],
          props: {},
        })),
      });
      return ids;
    };
    const words = Array.from({ length: extra }, (_, i) => `phrase number ${i + 1}`);
    const [windDown, sleepIn, many] = write(habits.page.id, [
      'I wind down with a book.',
      'Night owls sleep in.',
      words.join(', ') || 'Nothing else.',
    ]);
    const [gone] = write(mornings.page.id, ['Time to wind down.']);
    windDownBlock = windDown!;
    const collect = (phrase: string, sentence: string, blockId: string, pageId: string) => {
      const start = sentence.indexOf(phrase);
      return collectTerm(ws.db, {
        phrase,
        sentence,
        start,
        end: start + phrase.length,
        blockId,
        pageId,
      });
    };
    collect('sleep in', 'Night owls sleep in.', sleepIn!, habits.page.id);
    const term = collect('wind down', 'I wind down with a book.', windDown!, habits.page.id);
    collect('wind down', 'Time to wind down.', gone!, mornings.page.id);
    updateTerm(ws.db, { id: term.id, meaning: 'thư giãn dần', status: 'learning' });
    for (const word of words) collect(word, words.join(', '), many!, habits.page.id);
    applyChanges(ws.db, {
      batchId: crypto.randomUUID(),
      rootId: mornings.page.id,
      changes: [{ op: 'delete', id: gone! }],
    });
  });
  return { profile, windDownBlock };
}

async function openHabits(profile: string): Promise<Page> {
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Daily life').hover();
  await sidebarRow(page, 'Daily life').getByTestId('sidebar-expand').click();
  await sidebarRow(page, 'Habits and sleep').getByTestId('sidebar-link').click();
  await expectMainPage(page, 'Habits and sleep');
  return page;
}

const chips = (page: Page) => mainView(page).getByTestId('term-chip');
const chip = (page: Page, phrase: string) => chips(page).filter({ hasText: phrase });

/** A stored term and how many live blocks its note holds, read after the app has closed. */
async function stored(
  profile: string,
  key: string,
): Promise<{ props: TermProps; note: number } | undefined> {
  await launched?.close();
  launched = null;
  const ws = openWorkspace({ dir: join(profile, 'workspace'), migrationsFolder: STORE_MIGRATIONS });
  try {
    const id = findTermByKey(ws.db, key);
    if (!id) return undefined;
    const row = ws.sqlite
      .prepare<[string], { props: string }>('SELECT props FROM blocks WHERE id = ?')
      .get(id)!;
    const note = ws.sqlite
      .prepare<[string], { n: number }>(
        'SELECT COUNT(*) AS n FROM blocks WHERE parent_id = ? AND deleted_at IS NULL',
      )
      .get(id)!.n;
    return { props: JSON.parse(row.props) as TermProps, note };
  } finally {
    ws.close();
  }
}

test('the chip row lists the page’s terms in the order collected; hover shows the card; a click opens the peek', async () => {
  const { profile } = seed();
  const page = await openHabits(profile);
  await expect(mainView(page).getByTestId('term-count')).toHaveText('2');
  await expect(chips(page)).toHaveText(['sleep in', 'wind down']);
  // Without a meaning, the chip is faded.
  await expect(chip(page, 'sleep in')).toHaveAttribute('data-bare', '');
  await expect(chip(page, 'wind down')).not.toHaveAttribute('data-bare');
  await expect(chip(page, 'wind down')).toHaveAttribute('data-status', 'learning');

  await chip(page, 'wind down').hover();
  const card = page.getByTestId('term-hover');
  await expect(card).toBeVisible();
  await expect(card).toContainText('thư giãn dần');
  await expect(card).toContainText('Learning');
  await expect(card).toContainText('I wind down with a book.');
  await expect(card.getByTestId('term-hover-others')).toHaveText('and 1 more place · Mornings');
  // Moving into the card keeps it open.
  await card.hover();
  await page.waitForTimeout(400);
  await expect(card).toBeVisible();

  await chip(page, 'wind down').click();
  const peek = page.getByTestId('side-peek');
  await expect(peek.getByTestId('term-view')).toBeVisible();
  await expect(peek.getByTestId('term-phrase')).toHaveValue('wind down');
  await expect(peek.getByTestId('term-meaning')).toHaveValue('thư giãn dần');
  await expect(peek.getByTestId('term-status-learning')).toHaveAttribute('aria-checked', 'true');
  await expect(peek.getByTestId('term-topic')).toHaveText('Daily life');
  // A term has no page menu.
  await expect(peek.getByTestId('peek-menu')).toHaveCount(0);

  // Ctrl+click: a new tab.
  const tabs = await page.getByTestId('tab').count();
  await chip(page, 'sleep in').click({ modifiers: ['Control'] });
  await expect(page.getByTestId('tab')).toHaveCount(tabs + 1);
});

test('the chip menu sets the status, removes the term from the page and deletes it with Undo', async () => {
  const { profile } = seed();
  const page = await openHabits(profile);

  await chip(page, 'sleep in').click({ button: 'right' });
  const menu = page.getByTestId('term-menu');
  await menu.getByTestId('term-menu-status').hover();
  await page.getByTestId('term-status-known').click();
  await expect(chip(page, 'sleep in')).toHaveAttribute('data-status', 'known');

  // The last place of a term with no meaning or note: the term goes, with Undo.
  await chip(page, 'sleep in').click({ button: 'right' });
  await page.getByTestId('term-menu-remove').click();
  await expect(chips(page)).toHaveText(['wind down']);
  await expect(page.getByTestId('notice').last()).toContainText('Term deleted');
  await page.getByTestId('notice').last().getByTestId('notice-action').click();
  await expect(chips(page)).toHaveText(['sleep in', 'wind down']);

  await chip(page, 'wind down').click({ button: 'right' });
  await page.getByTestId('term-menu-delete').click();
  await expect(chips(page)).toHaveText(['sleep in']);
  await page.getByTestId('notice').last().getByTestId('notice-action').click();
  await expect(chips(page)).toHaveText(['sleep in', 'wind down']);

  // Removed from this page while it has a meaning: the term stays, with its other place.
  await chip(page, 'wind down').click({ button: 'right' });
  await page.getByTestId('term-menu-remove').click();
  await expect(chips(page)).toHaveText(['sleep in']);

  const windDown = await stored(profile, 'wind down');
  expect(windDown?.props.contexts.map((c) => c.sentence)).toEqual(['Time to wind down.']);
  expect((await stored(profile, 'sleep in'))?.props.status).toBe('known');
});

test('the term view renames, sets the meaning, goes to a place and keeps a deleted line', async () => {
  const { profile, windDownBlock } = seed();
  const page = await openHabits(profile);
  await chip(page, 'wind down').click();
  const peek = page.getByTestId('side-peek');
  const places = peek.getByTestId('term-place');
  await expect(places).toHaveCount(2);
  await expect(places.nth(1)).toHaveAttribute('data-gone', '');
  await expect(places.nth(1)).toContainText('Time to wind down.');
  await expect(places.nth(1)).toContainText('the line was deleted; its sentence is kept');

  // Another term's key is refused, and the phrase goes back.
  const phrase = peek.getByTestId('term-phrase');
  await phrase.fill('Sleep in!');
  await phrase.press('Enter');
  await expect(page.getByTestId('notice').last()).toContainText('Another term');
  await expect(phrase).toHaveValue('wind down');
  await phrase.fill('unwind');
  await phrase.press('Enter');
  await peek.getByTestId('term-meaning').fill('thư giãn');
  await peek.getByTestId('term-meaning').press('Enter');
  await peek.getByTestId('term-status-known').click();
  await expect(peek.getByTestId('term-status-known')).toHaveAttribute('aria-checked', 'true');

  // Go to: the main view reveals the line.
  await places.first().getByTestId('term-place-go').click();
  await expect(mainView(page).locator('[data-role="main"]')).toHaveAttribute(
    'data-revealed',
    windDownBlock,
  );

  const term = await stored(profile, 'unwind');
  expect(term?.props).toMatchObject({ phrase: 'unwind', meaning: 'thư giãn', status: 'known' });
});

test('the note is written only once typed', async () => {
  const { profile } = seed();
  let page = await openHabits(profile);
  await chip(page, 'sleep in').click();
  await expect(page.getByTestId('side-peek').getByTestId('term-view')).toBeVisible();
  expect((await stored(profile, 'sleep in'))?.note).toBe(0);

  // The tab comes back with the term in the side peek.
  launched = await launchApp({ userDataDir: profile });
  page = launched.page;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  const note = page.getByTestId('side-peek').getByTestId('term-note');
  await note.locator('.bn-editor').click();
  await page.keyboard.type('Wake up late on purpose.');
  await expect(page.getByTestId('peek-save-status')).toHaveText('Saved');
  expect((await stored(profile, 'sleep in'))?.note).toBe(1);
});

test('past two lines the row folds behind "+N more"', async () => {
  const { profile } = seed(40);
  const page = await openHabits(profile);
  await expect(mainView(page).getByTestId('term-count')).toHaveText('42');
  const more = mainView(page).getByTestId('term-chips-more');
  await expect(more).toBeVisible();
  const shown = await chips(page).count();
  expect(shown).toBeLessThan(42);
  await expect(more).toHaveText(`+${42 - shown} more`);
  await more.click();
  await expect(chips(page)).toHaveCount(42);
  await mainView(page).getByTestId('term-chips-less').click();
  await expect(chips(page)).toHaveCount(shown);
});
