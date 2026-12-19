// The vocabulary view (PLAN.md P15.7, ARCHITECTURE.md §14.6, design/english.html states 8 and 8b):
// a tab of its own from the sidebar's Vocabulary row (with its count) and the English page's bar;
// every term with its meaning, status, topic, places and day; a search over phrases and meanings,
// filters by topic, status and "No meaning", and sorts, all kept with the tab across a restart;
// meanings typed in place (Enter saves and moves on, Escape takes the draft back); a row opens the
// term in the side peek, Ctrl+click in a tab.
import { join } from 'node:path';
import type { TermProps } from '@mynote/model';
import {
  addRecord,
  applyChanges,
  collectTerm,
  createPage,
  findStudy,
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
import { expectMainPage, mainView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/**
 * Four terms, oldest first: "sleep in" (no meaning) and "wind down" (a meaning, learning) on
 * "Habits and sleep" under the Topics record "Daily life"; "keep track of" (theo dõi, known) on
 * "Exercise" under "Sports"; "a vicious circle" (no meaning) on "Notes", a page of the study
 * outside the Topics records, so without a topic.
 */
function seed(): string {
  return preparedProfile((ws: Workspace) => {
    const { topicsId } = setUpStudy(ws.db);
    const daily = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    const sports = addRecord(ws.db, { databaseId: topicsId, title: 'Sports' });
    const habits = createPage(ws.db, { parentId: daily.record.id, title: 'Habits and sleep' });
    const exercise = createPage(ws.db, { parentId: sports.record.id, title: 'Exercise' });
    const notes = createPage(ws.db, { parentId: findStudy(ws.db)!, title: 'Notes' });
    let now = Date.UTC(2026, 11, 10);
    let blocks = 0;
    const collect = (pageId: string, sentence: string, phrase: string) => {
      const blockId = crypto.randomUUID();
      applyChanges(ws.db, {
        batchId: crypto.randomUUID(),
        rootId: pageId,
        changes: [
          {
            op: 'upsert',
            id: blockId,
            type: 'paragraph',
            parentId: pageId,
            sortKey: `a${blocks++}`,
            content: [{ type: 'text', text: sentence, styles: {} }],
            props: {},
          },
        ],
      });
      const start = sentence.indexOf(phrase);
      now += 24 * 60 * 60 * 1000;
      return collectTerm(
        ws.db,
        { phrase, sentence, start, end: start + phrase.length, blockId, pageId },
        { now },
      );
    };
    collect(habits.page.id, 'Night owls sleep in.', 'sleep in');
    const windDown = collect(habits.page.id, 'I wind down with a book.', 'wind down');
    const track = collect(exercise.page.id, 'I keep track of my runs.', 'keep track of');
    collect(notes.page.id, 'It is a vicious circle.', 'a vicious circle');
    updateTerm(ws.db, { id: windDown.id, meaning: 'thư giãn dần', status: 'learning' });
    updateTerm(ws.db, { id: track.id, meaning: 'theo dõi', status: 'known' });
  });
}

async function openVocabulary(profile: string): Promise<Page> {
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  await waitForWorkspace(page);
  await expect(page.getByTestId('vocabulary-count')).toHaveText('4');
  await page.getByTestId('open-vocabulary').click();
  await expect(page.getByTestId('vocabulary-view')).toBeVisible();
  return page;
}

const rows = (page: Page) => page.getByTestId('vocab-row');
const phrases = (page: Page) => rows(page).getByTestId('vocab-phrase');
const row = (page: Page, phrase: string) =>
  rows(page).filter({ has: page.getByTestId('vocab-phrase').getByText(phrase, { exact: true }) });

async function storedMeaning(profile: string, key: string): Promise<string | undefined> {
  await launched?.close();
  launched = null;
  const ws = openWorkspace({ dir: join(profile, 'workspace'), migrationsFolder: STORE_MIGRATIONS });
  try {
    const id = findTermByKey(ws.db, key)!;
    const row = ws.sqlite
      .prepare<[string], { props: string }>('SELECT props FROM blocks WHERE id = ?')
      .get(id)!;
    return (JSON.parse(row.props) as TermProps).meaning;
  } finally {
    ws.close();
  }
}

test('lists every term with its meaning, status, topic, places and day; the bar leads back to English', async () => {
  const page = await openVocabulary(seed());
  await expect(page.getByTestId('vocab-count')).toHaveText('4 terms');
  await expect(phrases(page)).toHaveText([
    'a vicious circle',
    'keep track of',
    'wind down',
    'sleep in',
  ]);
  const windDown = row(page, 'wind down');
  await expect(windDown.getByTestId('vocab-meaning')).toHaveText('thư giãn dần');
  await expect(windDown.getByTestId('vocab-status-cell')).toHaveText('Learning');
  await expect(windDown.getByTestId('vocab-topic-cell')).toHaveText('Daily life');
  await expect(windDown.getByTestId('vocab-places')).toHaveText('1');
  await expect(row(page, 'sleep in').getByTestId('vocab-meaning')).toHaveText('Add a meaning');
  await expect(row(page, 'a vicious circle').getByTestId('vocab-topic-cell')).toHaveText('');
  await expect(page.getByTestId('tab').filter({ hasText: 'Vocabulary' })).toHaveCount(1);
  await expect(page.getByTestId('open-vocabulary')).toHaveAttribute('aria-current', 'page');

  // English / Vocabulary: the first crumb opens the English page, whose bar opens the list again.
  await page.getByTestId('vocab-crumb-study').click();
  await expectMainPage(page, 'English');
  await page.getByTestId('study-vocabulary').click();
  await expect(page.getByTestId('vocabulary-view')).toBeVisible();
  await page.getByTestId('history-back').click();
  await expectMainPage(page, 'English');
});

test('searches, filters and sorts, and the tab keeps them across a restart', async () => {
  const profile = seed();
  let page = await openVocabulary(profile);
  const search = page.getByTestId('vocab-search');

  // Phrases and meanings, accents optional.
  await search.fill('theo doi');
  await expect(phrases(page)).toHaveText(['keep track of']);
  await search.fill('wind');
  await expect(phrases(page)).toHaveText(['wind down']);
  await search.fill('');
  await expect(rows(page)).toHaveCount(4);

  await page.getByTestId('vocab-topic').click();
  await page.getByTestId('vocab-topic-none').click();
  await expect(phrases(page)).toHaveText(['a vicious circle']);
  await page.getByTestId('vocab-topic').click();
  await page.getByTestId('vocab-topic-all').click();

  await page.getByTestId('vocab-status').click();
  await page.getByTestId('vocab-status-new').click();
  await expect(phrases(page)).toHaveText(['a vicious circle', 'sleep in']);
  await expect(page.getByTestId('vocab-status')).toContainText('Status: New');

  await page.getByTestId('vocab-sort').click();
  await page.getByTestId('vocab-sort-phrase').click();
  await expect(phrases(page)).toHaveText(['a vicious circle', 'sleep in']);
  await page.getByTestId('vocab-status').click();
  await page.getByTestId('vocab-status-all').click();
  await expect(phrases(page)).toHaveText([
    'a vicious circle',
    'keep track of',
    'sleep in',
    'wind down',
  ]);

  await expect(page.getByTestId('vocab-no-meaning')).toContainText('2');
  await page.getByTestId('vocab-no-meaning').click();
  await expect(page.getByTestId('vocab-no-meaning')).toHaveAttribute('aria-pressed', 'true');
  await expect(phrases(page)).toHaveText(['a vicious circle', 'sleep in']);
  await page.getByTestId('vocab-topic').click();
  await page.getByRole('menu').getByText('Daily life').click();
  await expect(phrases(page)).toHaveText(['sleep in']);

  // The tab comes back with its filters and sort.
  await launched?.close();
  launched = await launchApp({ userDataDir: profile });
  page = launched.page;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('vocabulary-view')).toBeVisible();
  await expect(phrases(page)).toHaveText(['sleep in']);
  await expect(page.getByTestId('vocab-topic')).toContainText('Topic: Daily life');
  await expect(page.getByTestId('vocab-sort')).toContainText('Phrase A–Z');
});

test('meanings are typed in place: Enter saves and moves on, Escape takes the draft back', async () => {
  const profile = seed();
  const page = await openVocabulary(profile);
  await page.getByTestId('vocab-no-meaning').click();
  await expect(phrases(page)).toHaveText(['a vicious circle', 'sleep in']);

  await row(page, 'a vicious circle').getByTestId('vocab-meaning').click();
  const input = page.getByTestId('vocab-meaning-input');
  await expect(input).toBeFocused();
  await input.fill('vòng luẩn quẩn');
  await input.press('Enter');
  // Saved: the row leaves the "No meaning" list, and the next row's meaning is being typed.
  await expect(phrases(page)).toHaveText(['sleep in']);
  await expect(page.getByTestId('vocab-no-meaning')).toContainText('1');
  await expect(row(page, 'sleep in').getByTestId('vocab-meaning-input')).toBeFocused();
  await page.keyboard.type('ngủ nướng');
  await page.keyboard.press('Escape');
  await expect(row(page, 'sleep in').getByTestId('vocab-meaning')).toHaveText('Add a meaning');
  // A click on the meaning edits; it does not open the term.
  await expect(page.getByTestId('side-peek')).toHaveCount(0);

  expect(await storedMeaning(profile, 'a vicious circle')).toBe('vòng luẩn quẩn');
  expect(await storedMeaning(profile, 'sleep in')).toBeUndefined();
});

test('a row opens the term in the side peek, Ctrl+click in a tab', async () => {
  const page = await openVocabulary(seed());
  await row(page, 'wind down').getByTestId('vocab-phrase').click();
  const peek = page.getByTestId('side-peek');
  await expect(peek.getByTestId('term-phrase')).toHaveValue('wind down');
  await expect(row(page, 'wind down')).toHaveAttribute('data-peeked', 'true');

  // A filter changed with the term open keeps it open.
  await page.getByTestId('vocab-search').fill('wind');
  await expect(phrases(page)).toHaveText(['wind down']);
  await expect(peek.getByTestId('term-phrase')).toHaveValue('wind down');

  // A status changed in the term view shows in the list.
  await peek.getByTestId('term-status-known').click();
  await expect(row(page, 'wind down').getByTestId('vocab-status-cell')).toHaveText('Known');

  const tabs = await page.getByTestId('tab').count();
  await row(page, 'wind down')
    .getByTestId('vocab-phrase')
    .click({ modifiers: ['Control'] });
  await expect(page.getByTestId('tab')).toHaveCount(tabs + 1);
  await expect(mainView(page).getByTestId('vocabulary-view')).toBeVisible();
});
