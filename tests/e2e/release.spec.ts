// Release checks (PLAN.md P10): A16, pasting hundreds of blocks that survive a reload and a crash
// once saved; an import cut short by a forced termination leaves the workspace whole (P10.3).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkWorkspace, listChildPages, openWorkspace } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { STORE_MIGRATIONS } from '../helpers/temp-dir';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { focusEnd, shownBlocks, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView, sidebarTitles } from './helpers/pages';

let launched: LaunchedApp | null = null;
let profile: string | null = null;
const folders: string[] = [];

test.afterEach(async () => {
  await launched?.close().catch(() => undefined);
  launched = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Launches on a profile that survives restarts within one test. */
async function start(): Promise<LaunchedApp> {
  launched = await launchApp(profile ? { userDataDir: profile } : {});
  profile = launched.userDataDir;
  await waitForWorkspace(launched.page);
  return launched;
}

/** Ends the app and all its processes at once, like End process tree in Task Manager. */
function killApp(): void {
  const pid = launched!.app.process().pid!;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F']);
  else process.kill(pid, 'SIGKILL');
  launched = null;
}

/** A 1×1 PNG the browser can decode. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

const SPACE = '00000000-0000-4000-8000-000000000fff';
const notionId = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/**
 * Notion's clipboard for a selection of `paragraphs` text blocks, with a toggle whose second child
 * is missing, an image (Notion copies only its address) and a database (only its ID).
 */
function largeNotionSelection(paragraphs: number): { formats: Record<string, string> } {
  const blocks: unknown[] = [];
  let next = 1;
  const record = (fields: Record<string, unknown>) => ({
    version: 3,
    parent_table: 'block',
    alive: true,
    space_id: SPACE,
    created_time: 1763100000000,
    last_edited_time: 1763100000000,
    ...fields,
  });
  const top = (id: string, records: Record<string, unknown>[]) =>
    blocks.push({
      blockId: id,
      blockSubtree: {
        __version__: 3,
        block: Object.fromEntries(
          records.map((r) => [r.id as string, { value: { value: r, role: 'editor' } }]),
        ),
      },
    });
  for (let i = 0; i < paragraphs; i += 1) {
    const id = notionId(next++);
    top(id, [record({ id, type: 'text', properties: { title: [[`Dòng số ${i + 1}`]] } })]);
  }
  const toggle = notionId(next++);
  const child = notionId(next++);
  const lost = notionId(next++);
  top(toggle, [
    record({
      id: toggle,
      type: 'toggle',
      properties: { title: [['Chi tiết']] },
      content: [child, lost],
    }),
    record({ id: child, type: 'text', properties: { title: [['Dòng con']] }, parent_id: toggle }),
  ]);
  const image = notionId(next++);
  top(image, [
    record({
      id: image,
      type: 'image',
      properties: { source: [['https://example.com/picture.png']] },
      format: { display_source: 'https://example.com/picture.png' },
    }),
  ]);
  const database = notionId(next++);
  const collection = notionId(next++);
  top(database, [
    record({
      id: database,
      type: 'collection_view',
      view_ids: [notionId(next)],
      collection_id: collection,
      format: { collection_pointer: { id: collection, table: 'collection', spaceId: SPACE } },
    }),
  ]);
  return {
    formats: {
      'text/_notion-blocks-v3-production': JSON.stringify({
        blocks,
        action: 'copy',
        wasContiguousSelection: true,
        spaceId: SPACE,
      }),
      'text/plain': Array.from({ length: paragraphs }, (_, i) => `Dòng số ${i + 1}`).join('\n'),
    },
  };
}

/** A paste event carrying these formats and files, as another app would put them on the clipboard. */
async function paste(
  page: Page,
  formats: Record<string, string>,
  files: { name: string; bytes: number[] }[] = [],
): Promise<void> {
  await page.evaluate(
    ({ formats, files }) => {
      const transfer = new DataTransfer();
      for (const [type, value] of Object.entries(formats)) transfer.setData(type, value);
      for (const f of files) {
        transfer.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: 'image/png' }));
      }
      (document.activeElement ?? document.body).dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
      );
    },
    { formats, files },
  );
}

test('A16: hundreds of pasted blocks report what is missing, store files locally, and survive a reload and a crash', async () => {
  test.setTimeout(120_000);
  const { page } = await start();
  await focusEnd(page);
  await paste(page, largeNotionSelection(400).formats);

  // 400 paragraphs, the toggle and its one child, the image and database placeholders, and the
  // empty starter paragraph the paste landed in (Notion's first block takes its place).
  const blocks = mainView(page).locator('.bn-editor [data-node-type="blockOuter"]');
  await expect(blocks).toHaveCount(404, { timeout: 30_000 });
  const notice = page.getByTestId('notice').filter({ hasText: 'Pasted with 3 problems' });
  await expect(notice).toBeVisible();
  await notice.getByTestId('notice-action').click();
  const codes = await page
    .getByTestId('paste-issue')
    .evaluateAll((items) => items.map((i) => i.getAttribute('data-code')).sort());
  expect(codes).toEqual(['missing-asset', 'missing-child', 'reference-only']);
  await page.keyboard.press('Escape');

  // A screenshot pasted after them is stored in the workspace, not linked.
  await mainView(page).getByText('Dòng số 400', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await paste(page, {}, [{ name: '', bytes: [...PNG] }]);
  await expect(mainView(page).getByTestId('image-block')).toHaveCount(1);
  await waitForSaved(page);
  const assetDir = join(profile!, 'workspace', 'assets');
  const stored = readdirSync(assetDir, { recursive: true, withFileTypes: true }).filter(
    (e) => e.isFile() && /^[0-9a-f]{64}$/.test(e.name),
  );
  expect(stored).toHaveLength(1);

  const before = await shownBlocks(page);
  expect(before.length).toBeGreaterThan(400);
  await page.reload();
  await waitForWorkspace(page);
  await expect.poll(() => shownBlocks(page)).toEqual(before);

  killApp();
  const { page: again } = await start();
  await expect.poll(() => shownBlocks(again)).toEqual(before);
  await expect(mainView(again).getByTestId('image-block').locator('img')).toBeVisible();
});

test('an import ended by a forced termination leaves the workspace whole: all of it or none', async () => {
  test.setTimeout(180_000);
  // A Markdown folder big enough that the import takes a moment: 600 pages of 40 paragraphs.
  const source = mkdtempSync(join(tmpdir(), 'mynote-e2e-import-'));
  folders.push(source);
  const PAGES = 600;
  for (let i = 0; i < PAGES; i += 1) {
    const dir = join(source, `phan-${Math.floor(i / 100)}`);
    mkdirSync(dir, { recursive: true });
    const body = Array.from({ length: 40 }, (_, j) => `Đoạn ${j + 1} của trang ${i + 1}.`);
    writeFileSync(join(dir, `trang-${i + 1}.md`), `# Trang ${i + 1}\n\n${body.join('\n\n')}\n`);
  }

  const { app, page } = await start();
  const sidebarBefore = (await sidebarTitles(page)).length;
  await mockDialogs(app, { open: [source] });
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: /Markdown folder/ }).click();
  await expect(page.getByText('Importing Markdown…')).toBeVisible();
  await page.waitForTimeout(300);
  killApp();

  // The workspace opens, passes every check, and holds either the whole import or none of it.
  const ws = openWorkspace({
    dir: join(profile!, 'workspace'),
    migrationsFolder: STORE_MIGRATIONS,
  });
  let imported: number;
  try {
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    const pages = ws.sqlite
      .prepare<[], { n: number }>(`SELECT count(*) AS n FROM blocks WHERE type = 'page'`)
      .get()!.n;
    const top = listChildPages(ws.db, ws.rootId).length;
    imported = top - sidebarBefore;
    // Nothing (only the starter page) or everything (the folder, its 6 parts and 600 pages).
    expect([1, 1 + 1 + 6 + PAGES]).toContain(pages);
  } finally {
    ws.close();
  }
  process.stdout.write(`import outcome: ${imported} top-level pages added
`);
  test.info().annotations.push({
    type: 'outcome',
    description: imported > 0 ? 'the import finished before the kill' : 'the import was cut short',
  });

  const { page: again } = await start();
  await expect.poll(async () => (await sidebarTitles(again)).length).toBe(sidebarBefore + imported);
});
