// Import (ARCHITECTURE.md §11.2): a Notion export, Markdown files and folders, and CSV files chosen
// in the file dialog arrive as pages at the end of the sidebar, open, and report what they changed.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeAssetBytes, writeImport } from '@mynote/store';
import { expect, test } from '@playwright/test';
import { buildZip } from '../helpers/zip-writer';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import {
  expectMainPage,
  mainView,
  preparedProfile,
  sidebarRow,
  sidebarTitles,
} from './helpers/pages';

const FIXTURE = join(import.meta.dirname, '../fixtures/notion-export/test-page.zip');
const ROOT_TITLE = 'MyNote — bộ mẫu import Notion';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

async function chooseImport(
  page: LaunchedApp['page'],
  item = 'Notion export (HTML, ZIP)',
): Promise<void> {
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: item }).click();
}

const folders: string[] = [];
test.afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A folder of files for one test, removed when it ends. */
function scratchFolder(files: Record<string, string | Uint8Array>): string {
  const dir = mkdtempSync(join(tmpdir(), 'mynote-e2e-import-'));
  folders.push(dir);
  for (const [name, data] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, data);
  }
  return dir;
}

test('a Notion export imports as pages with databases, files and a report', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  await mockDialogs(app, { open: [FIXTURE] });
  await chooseImport(page);

  // The imported page opens, and sits at the end of the sidebar.
  await expectMainPage(page, ROOT_TITLE);
  await expect(sidebarRow(page, ROOT_TITLE)).toBeVisible();
  expect((await sidebarTitles(page)).at(-1)).toBe(ROOT_TITLE);

  const view = mainView(page);
  await expect(view.getByTestId('database')).toHaveCount(2);
  await expect(view.getByTestId('database').nth(1).getByTestId('database-row')).toHaveCount(3);
  await expect(view.getByTestId('image-block')).toHaveCount(1);
  await expect(view.getByTestId('file-block')).toContainText('tep-dinh-kem.txt');
  await expect(view.getByTestId('fallback-block').first()).toBeVisible();
  // The two columns sit side by side (P11.6).
  const columns = view.getByTestId('column');
  await expect(columns).toHaveCount(2);
  await expect(columns.nth(0)).toContainText('Cột trái');
  const [left, right] = await Promise.all([
    columns.nth(0).boundingBox(),
    columns.nth(1).boundingBox(),
  ]);
  expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  expect(Math.abs(right!.y - left!.y)).toBeLessThan(2);
  await expect(
    view.locator('.bn-block-content[data-content-type="heading"]').first(),
  ).toContainText('Tiêu đề cấp 1');

  // The notice sums it up; Details lists what was changed or left out.
  const notice = page.getByTestId('notice').filter({ hasText: 'Imported 3 pages' });
  await expect(notice).toContainText('2 databases with 5 records, 2 files');
  await notice.getByTestId('notice-action').click();
  const report = page.getByTestId('import-report');
  await expect(report.getByTestId('import-summary')).toContainText('Imported 3 pages');
  await expect(report.locator('[data-code="columns-flattened"]')).toHaveCount(0);
  await expect(report.locator('[data-code="file-skipped"]')).toContainText('bien-ban.txt');
  await page.keyboard.press('Escape');
  await expect(report).toHaveCount(0);

  // Everything was written before the notice: it is all there after a restart.
  const profile = launched.userDataDir;
  await app.close();
  launched = await launchApp({ userDataDir: profile });
  await waitForWorkspace(launched.page);
  await sidebarRow(launched.page, ROOT_TITLE).click();
  await expectMainPage(launched.page, ROOT_TITLE);
  await expect(mainView(launched.page).getByTestId('database')).toHaveCount(2);
});

test('a file that is not a Notion export is refused with a reason, and nothing is added', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const before = await sidebarTitles(page);
  const notZip = join(tmpdir(), `mynote-e2e-not-a-zip-${Date.now()}.zip`);
  writeFileSync(notZip, '<html><body>not a zip</body></html>');
  try {
    await mockDialogs(app, { open: [notZip] });
    await chooseImport(page);
    await expect(page.getByTestId('notice').filter({ hasText: 'Import failed' })).toContainText(
      'not a ZIP archive',
    );
  } finally {
    rmSync(notZip, { force: true });
  }
  expect(await sidebarTitles(page)).toEqual(before);

  // Cancelling the dialog does nothing at all.
  await mockDialogs(app, {});
  await chooseImport(page);
  await expect(page.getByTestId('notice').filter({ hasText: 'Importing' })).toHaveCount(0);
  expect(await sidebarTitles(page)).toEqual(before);
});

test('a Markdown folder imports as nested pages with links between them', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const dir = scratchFolder({
    'Sổ tay/Dự án.md': '# Dự án\n\nXem [Ghi chú](Dự%20án/Ghi%20chú.md).\n\n- [x] Việc đã xong',
    'Sổ tay/Dự án/Ghi chú.md': '# Ghi chú\n\nQuay lại [[Dự án]].',
    'Sổ tay/Nhật ký.md': '## Thứ hai\n\n| A | B |\n| - | - |\n| 1 | 2 |',
  });
  await mockDialogs(app, { open: [join(dir, 'Sổ tay')] });
  await chooseImport(page, 'Markdown folder');

  // The chosen folder becomes the page that holds the rest, and opens.
  await expectMainPage(page, 'Sổ tay');
  expect((await sidebarTitles(page)).at(-1)).toBe('Sổ tay');
  await expect(page.getByTestId('notice').filter({ hasText: 'Imported 4 pages' })).toBeVisible();
  const view = mainView(page);
  await view.getByTestId('page-block').filter({ hasText: 'Dự án' }).click();
  await expectMainPage(page, 'Dự án');
  await expect(view.locator('[data-content-type="checkListItem"] input')).toBeChecked();
  // The link is a mention of the subpage; following it opens that page.
  await view.locator('[data-content-type="paragraph"]').getByText('Ghi chú').click();
  await expectMainPage(page, 'Ghi chú');
});

test('Markdown files chosen together import with the images next to them', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const dir = scratchFolder({ 'Ảnh.md': '# Có ảnh\n\n![Một điểm](diem.png)', 'diem.png': png });
  await mockDialogs(app, { open: [join(dir, 'Ảnh.md')] });
  await chooseImport(page, 'Markdown files (.md, ZIP)');
  await expectMainPage(page, 'Có ảnh');
  await expect(mainView(page).getByTestId('image-block')).toHaveCount(1);
  await expect(page.getByTestId('notice').filter({ hasText: '1 page, 1 file' })).toBeVisible();
});

test('a CSV imports as a database after choosing the title column and the types', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const dir = scratchFolder({
    'Chi tiêu.csv':
      'Ngày;Món;Giá;Loại\n08/12/2026;Cà phê;45.000;Đồ uống\n07/12/2026;Bánh mì;25.000;Đồ ăn\n;Trà;abc;Đồ uống\n',
  });
  await mockDialogs(app, { open: [join(dir, 'Chi tiêu.csv')] });
  await chooseImport(page, 'CSV as a database');

  const dialog = page.getByTestId('csv-import');
  await expect(dialog).toContainText('3 rows');
  const column = (n: number) => dialog.locator(`[data-testid="csv-column"][data-column="${n}"]`);
  await expect(column(1)).toContainText('Cà phê, Bánh mì, Trà');
  // Nothing is guessed: the first column is the title and every other column is text.
  await expect(column(0).getByTestId('csv-type')).toHaveValue('title');
  await expect(column(2).getByTestId('csv-type')).toHaveValue('text');
  await column(1).getByTestId('csv-type').selectOption('title');
  await expect(column(0).getByTestId('csv-type')).toHaveValue('text');
  await column(0).getByTestId('csv-type').selectOption('date');
  await column(2).getByTestId('csv-type').selectOption('number');
  await column(3).getByTestId('csv-type').selectOption('select');
  // Semicolons suggest a decimal comma: 45.000 is forty-five thousand.
  await expect(dialog.getByTestId('csv-decimal')).toHaveValue(',');
  await expect(dialog.getByTestId('csv-date-order')).toHaveValue('dmy');
  await dialog.getByTestId('csv-import-confirm').click();
  await expect(dialog).toHaveCount(0);

  await expectMainPage(page, 'Chi tiêu');
  const database = mainView(page).getByTestId('database');
  await expect(database.getByTestId('database-row')).toHaveCount(3);
  // Titles and numbers are edited in place, so their cells are named by the field's value.
  const first = database.getByTestId('database-row').first();
  for (const value of ['Cà phê', '2026-12-08', '45000', 'Đồ uống'])
    await expect(first.getByRole('cell', { name: value, exact: true })).toBeVisible();
  const notice = page.getByTestId('notice').filter({ hasText: '1 database with 3 records' });
  await notice.getByTestId('notice-action').click();
  await expect(
    page.getByTestId('import-report').locator('[data-code="invalid-value"]'),
  ).toContainText('Giá: abc');
});

test('cancelling the CSV dialog imports nothing', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const before = await sidebarTitles(page);
  const dir = scratchFolder({ 'a.csv': 'Name\nOne\n' });
  await mockDialogs(app, { open: [join(dir, 'a.csv')] });
  await chooseImport(page, 'CSV as a database');
  await expect(page.getByTestId('csv-import')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('csv-import')).toHaveCount(0);
  expect(await sidebarTitles(page)).toEqual(before);
});

const NOTION = (n: number) => `4306b585-70bb-8000-8000-${String(n).padStart(12, '0')}`;
/** A 1×1 PNG the browser can decode. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('Repair from a Notion export gives back equations stored as code and image widths', async () => {
  // A page imported by an earlier version: equations as inline code, the image without a width.
  const profile = preparedProfile((ws) => {
    const asset = storeAssetBytes(ws, { bytes: new Uint8Array(PNG), source: 'import' }).id;
    const ids = { page: randomUUID(), list: randomUUID(), image: randomUUID() };
    writeImport(ws.db, {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'Export.zip',
      parentId: ws.rootId,
      roots: [
        {
          id: ids.page,
          type: 'page',
          props: { title: 'Vectơ' },
          content: null,
          children: [
            {
              id: ids.list,
              type: 'bulletListItem',
              props: {},
              content: [
                { type: 'text', text: '\\|\\mathbf{u}\\|', styles: { code: true } },
                { type: 'text', text: ': Length of vector ', styles: {} },
                { type: 'text', text: '\\mathbf{u}', styles: { code: true } },
              ],
              children: [],
            },
            {
              id: ids.image,
              type: 'image',
              props: { assetId: asset, name: 'a.png' },
              content: null,
              children: [],
            },
          ],
        },
      ],
      origins: [
        { sourceSystem: 'notion', sourceId: NOTION(1), localId: ids.page },
        { sourceSystem: 'notion', sourceId: NOTION(2), localId: ids.list },
        { sourceSystem: 'notion', sourceId: NOTION(3), localId: ids.image },
      ],
      report: {},
    });
  });
  folders.push(profile);
  const exportZip = join(
    scratchFolder({
      'Export.zip': buildZip([
        {
          name: `Vectơ ${NOTION(1).replace(/-/g, '')}.html`,
          data:
            `<html><body><article id="${NOTION(1)}" class="page"><div class="page-body">` +
            `<ul id="${NOTION(2)}" class="bulleted-list"><li>` +
            `<span data-notion-inline-equation="\\|\\mathbf{u}\\|">u</span>: Length of vector ` +
            `<span data-notion-inline-equation="\\mathbf{u}">u</span></li></ul>` +
            `<figure id="${NOTION(3)}" class="image"><a href="a.png"><img style="width:320px" src="a.png"/></a></figure>` +
            `</div></article></body></html>`,
        },
      ]),
    }),
    'Export.zip',
  );

  launched = await launchApp({ userDataDir: profile });
  const { app, page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Vectơ').click();
  await expectMainPage(page, 'Vectơ');
  const view = mainView(page);
  await expect(view.locator('.bn-inline-content code:not(pre code)')).toHaveCount(2);
  await expect(view.getByTestId('equation-inline')).toHaveCount(0);

  // The open page is patched in place.
  await mockDialogs(app, { open: [exportZip] });
  await chooseImport(page, 'Repair from a Notion export');
  await expect(page.getByTestId('notice').filter({ hasText: 'Repaired' })).toContainText(
    'Repaired 2 inline equations and 1 image width.',
  );
  await expect(view.getByTestId('equation-inline').locator('.katex')).toHaveCount(2);
  await expect(view.locator('.bn-inline-content code:not(pre code)')).toHaveCount(0);
  const imageWidth = () =>
    view
      .getByTestId('image-block')
      .locator('img')
      .evaluate((img) => Math.round(img.getBoundingClientRect().width));
  await expect.poll(imageWidth).toBe(320);

  // Kept after a reload; a second repair finds nothing to do. A reload skips the flush a real
  // close or lock does, so wait for the tab session (saved 500 ms after a change) to name the page.
  const pageId = await view.getAttribute('data-page-id');
  await expect
    .poll(() =>
      existsSync(join(profile, 'ui-state.json'))
        ? readFileSync(join(profile, 'ui-state.json'), 'utf8')
        : '',
    )
    .toContain(`"current":{"main":"${pageId}"`);
  await page.reload();
  await waitForWorkspace(page);
  await expect(view.getByTestId('equation-inline').locator('.katex')).toHaveCount(2);
  await expect.poll(imageWidth).toBe(320);
  await mockDialogs(app, { open: [exportZip] });
  await chooseImport(page, 'Repair from a Notion export');
  await expect(page.getByTestId('notice').filter({ hasText: 'Nothing to repair' })).toBeVisible();
});
