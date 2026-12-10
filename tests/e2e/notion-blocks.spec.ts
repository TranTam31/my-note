// Notion parity blocks (PLAN.md P11): dividers, code blocks and quotes typed with their Markdown
// shortcuts, kept across a reload, blocks that hold no children giving back what Tab nests, and
// code blocks with languages, highlighting and a copy button.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { applyChanges } from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import {
  endUndoStep,
  focusEnd,
  pasteFormats,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/** Each block's type, depth and text, in document order. */
function blocks(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.bn-editor [data-node-type="blockOuter"]')].map(
      (outer) => {
        let depth = 0;
        for (let p = outer.parentElement; p; p = p.parentElement) {
          if (p.getAttribute('data-node-type') === 'blockOuter') depth += 1;
        }
        const content = outer.querySelector<HTMLElement>('.bn-block-content');
        // Text only: a code block also holds its language picker.
        const inline = content?.querySelector('.bn-inline-content');
        const text = (inline?.textContent ?? '').trim();
        return `${'  '.repeat(depth)}${content?.getAttribute('data-content-type')}${text ? ` ${text}` : ''}`;
      },
    ),
  );
}

test('dividers, code blocks and quotes are typed with Markdown shortcuts and kept', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  const before = await blocks(page);

  // `---` makes a divider and the caret goes on a new line under it.
  await page.keyboard.press('Enter');
  await page.keyboard.type('---');
  await page.keyboard.type('Dưới đường kẻ');
  // A divider holds nothing: Tab under it leaves the line where it is, caret included.
  await page.keyboard.press('Tab');
  await page.keyboard.type(' vẫn ở đây');
  await endUndoStep(page);

  // ``` makes a code block at once, as in Notion; Tab inside it indents the line.
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type('if (a) {');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('chạy();');
  await endUndoStep(page);
  // ArrowDown at the end of the last block leaves the code block for a new line.
  await page.keyboard.press('ArrowDown');

  expect((await blocks(page)).slice(before.length)).toEqual([
    'divider',
    'paragraph Dưới đường kẻ vẫn ở đây',
    'codeBlock if (a) {\n  chạy();',
    'paragraph',
  ]);
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect((await blocks(page)).slice(before.length)).toEqual([
    'divider',
    'paragraph Dưới đường kẻ vẫn ở đây',
    'codeBlock if (a) {\n  chạy();',
    'paragraph',
  ]);
  await expect(page.locator('.bn-editor hr')).toHaveCount(1);
  await expect(page.locator('.bn-editor pre code')).toHaveCount(1);
});

test('`---` at the start of a line with text puts the divider above and keeps the text', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  const before = await blocks(page);

  await page.keyboard.press('Enter');
  await page.keyboard.type('Dòng có sẵn');
  await endUndoStep(page);
  await page.keyboard.press('Home');
  await page.keyboard.type('---');
  // The caret stays at the start of the line's text.
  await page.keyboard.type('Đầu ');
  await endUndoStep(page);
  expect((await blocks(page)).slice(before.length)).toEqual([
    'divider',
    'paragraph Đầu Dòng có sẵn',
  ]);

  // Undo takes back the words, then the divider, giving back what was typed.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before.length)).toEqual(['paragraph ---Dòng có sẵn']);
  await page.keyboard.press('Control+y');
  await waitForSaved(page);
  await page.reload();
  await waitForWorkspace(page);
  expect((await blocks(page)).slice(before.length)).toEqual(['divider', 'paragraph Dòng có sẵn']);
});

test('a quote is typed with `> `, holds blocks under it, and one undo removes a divider', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  const before = await blocks(page);

  await page.keyboard.press('Enter');
  await page.keyboard.type('> ');
  await page.keyboard.type('Học, học nữa, học mãi');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Lời bình');
  await endUndoStep(page);
  expect((await blocks(page)).slice(before.length)).toEqual([
    'quote Học, học nữa, học mãi',
    '  paragraph Lời bình',
  ]);

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Alt+0');
  await page.keyboard.type('---');
  await endUndoStep(page);
  const withDivider = (await blocks(page)).slice(before.length);
  expect(withDivider.slice(-2)).toEqual(['divider', 'paragraph']);

  // The divider and the line made for the caret go in one step.
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before.length).slice(-1)).toEqual(['paragraph ---']);
  await waitForSaved(page);
});

test('a code block opens Notion language names, saves a new language and copies its code', async () => {
  let pageId = '';
  const profile = preparedProfile((ws) => {
    pageId = addPage(ws, ws.rootId, 'Mã');
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'codeBlock',
          parentId: pageId,
          sortKey: 'a0',
          props: { language: 'TypeScript' },
          content: [{ type: 'text', text: 'const chào = 1;', styles: {} }],
        },
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'paragraph',
          parentId: pageId,
          sortKey: 'a1',
          props: {},
          content: [],
        },
      ],
    });
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await page.getByTestId('sidebar-link').filter({ hasText: 'Mã' }).click();
    await expectMainPage(page, 'Mã');
    const view = mainView(page);
    const select = view.locator('[data-content-type="codeBlock"] select');
    await expect(select).toHaveValue('typescript');
    // The language at the top left opens a list; a few letters find the language.
    await view.locator('[data-content-type="codeBlock"] pre').hover();
    await expect(page.getByTestId('code-language')).toHaveText('TypeScript');
    await page.getByTestId('code-language').click();
    await page.getByTestId('code-language-search').fill('pyt');
    await expect(page.getByTestId('code-language-option').first()).toHaveText('Python');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('code-language-picker')).toHaveCount(0);
    await expect(select).toHaveValue('python');
    await waitForSaved(page);

    await view.locator('[data-content-type="codeBlock"] pre').hover();
    await page.getByTestId('code-actions').getByRole('button', { name: 'Copy' }).click();
    await expect(page.getByText('Code copied.')).toBeVisible();
    await view.locator('[data-content-type="paragraph"] .bn-inline-content').last().click();
    await page.keyboard.press('Control+v');
    await expect(
      view.locator('[data-content-type="paragraph"] .bn-inline-content').last(),
    ).toHaveText('const chào = 1;');
    await waitForSaved(page);

    await page.reload();
    await waitForWorkspace(page);
    await expect(mainView(page).locator('[data-content-type="codeBlock"] select')).toHaveValue(
      'python',
    );
  } finally {
    await launched.close();
    launched = null;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('code in Notion languages beyond the first list, or in unknown ones, opens and is coloured', async () => {
  let pageId = '';
  const code = (sortKey: string, language: string, text: string) => ({
    op: 'upsert' as const,
    id: randomUUID(),
    type: 'codeBlock',
    parentId: pageId,
    sortKey,
    props: { language },
    content: [{ type: 'text' as const, text, styles: {} }],
  });
  const profile = preparedProfile((ws) => {
    pageId = addPage(ws, ws.rootId, 'Ngôn ngữ');
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        code('a0', 'powershell', 'Get-ChildItem -Recurse | Sort-Object Length'),
        code('a1', 'nasm', 'mov eax, 1'),
        code('a2', 'Agda', 'data Nat : Set where'),
      ],
    });
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await page.getByTestId('sidebar-link').filter({ hasText: 'Ngôn ngữ' }).click();
    await expectMainPage(page, 'Ngôn ngữ');
    const view = mainView(page);
    await expect(page.getByTestId('editor-failed')).toHaveCount(0);
    const selects = view.locator('[data-content-type="codeBlock"] select');
    await expect(selects).toHaveCount(3);
    await expect(selects.nth(0)).toHaveValue('powershell');
    await expect(selects.nth(1)).toHaveValue('asm');
    await expect(selects.nth(2)).toHaveValue('text');
    // The PowerShell grammar loads on demand and colours the code.
    await expect(
      view.locator('[data-content-type="codeBlock"]').first().locator('code span[style]').first(),
    ).toBeVisible();
  } finally {
    await launched.close();
    launched = null;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('bookmarks, embeds and Drive files pasted from Notion are bookmarks (P11.12)', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const n = (k: number) => `00000000-0000-4000-8000-00000000000${k}`;
  const records = {
    [n(1)]: {
      value: {
        id: n(1),
        type: 'bookmark',
        properties: { link: [['https://lessons.example/bai-1']], title: [['Bài giảng 1']] },
      },
    },
    [n(2)]: {
      value: {
        id: n(2),
        type: 'embed',
        properties: { source: [['https://docs.example/sheet/1']] },
      },
    },
    [n(3)]: {
      value: {
        id: n(3),
        type: 'drive',
        format: { drive_properties: { url: 'https://drive.example/file/1', title: 'Báo cáo' } },
      },
    },
  };
  await pasteFormats(page, {
    'text/_notion-blocks-v3-production': JSON.stringify({
      blocks: [1, 2, 3].map((k) => ({ blockId: n(k), blockSubtree: { block: records } })),
    }),
  });
  const view = mainView(page);
  await expect(view.getByTestId('bookmark-title')).toHaveText([
    'Bài giảng 1',
    'https://docs.example/sheet/1',
    'Báo cáo',
  ]);
  await expect(view.getByTestId('fallback-block')).toHaveCount(0);
  await waitForSaved(page);
});
