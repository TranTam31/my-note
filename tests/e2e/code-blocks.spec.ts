// Code blocks as Notion edits them (PLAN.md P11.3): ``` without a space, the searchable language
// picker and the last language for new blocks, Tab and Shift+Tab over lines, Ctrl+A, leaving the
// block with ArrowDown, and code pasted from Markdown, web pages, chat apps and VS Code.
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import {
  endUndoStep,
  focusEnd,
  pasteFormats,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/** Each block after the first `skip`: its type, a code block's language, and its text. */
async function blocksAfter(page: Page, skip: number): Promise<string[]> {
  const all = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.bn-editor .bn-block-content')].map((content) => {
      const type = content.getAttribute('data-content-type');
      const language = content.querySelector('select')?.value;
      const text = content.querySelector('.bn-inline-content')?.textContent ?? '';
      return [type, language, text].filter((part) => part).join(' | ');
    }),
  );
  return all.slice(skip);
}

const blockCount = (page: Page) => page.locator('.bn-editor .bn-block-content').count();

async function pickLanguage(page: Page, search: string): Promise<void> {
  await page.locator('.bn-editor [data-content-type="codeBlock"] pre').last().hover();
  await page.getByTestId('code-language').click();
  await page.getByTestId('code-language-search').fill(search);
  await page.keyboard.press('Enter');
}

test('``` makes a code block at once; lines indent together; the picker searches and is remembered', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blockCount(page)) - 1;

  // No space needed; undo gives back the backticks.
  await page.keyboard.type('```');
  expect(await blocksAfter(page, before)).toEqual(['codeBlock | text']);
  await page.keyboard.press('Control+z');
  expect(await blocksAfter(page, before)).toEqual(['paragraph | ```']);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await endUndoStep(page);
  await page.keyboard.type('```');
  await page.keyboard.type('if (a) {');
  await page.keyboard.press('Enter');
  await page.keyboard.type('run();');
  await endUndoStep(page);

  // Ctrl+A selects the code only; Tab and Shift+Tab move every selected line.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Tab');
  expect(await blocksAfter(page, before)).toEqual(['codeBlock | text |   if (a) {\n  run();']);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await blocksAfter(page, before)).toEqual(['codeBlock | text | if (a) {\nrun();']);

  // The picker finds PowerShell from "pow"; Escape on a second opening changes nothing.
  await pickLanguage(page, 'pow');
  expect(await blocksAfter(page, before)).toEqual(['codeBlock | powershell | if (a) {\nrun();']);
  await page.getByTestId('code-language').click();
  await expect(page.getByTestId('code-language-option').first()).toHaveText('PowerShell');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('code-language-picker')).toHaveCount(0);

  // ArrowDown on the last line of the last block leaves it for a new line.
  await page.locator('.bn-editor [data-content-type="codeBlock"] .bn-inline-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('Sau khối mã');
  await endUndoStep(page);

  // A new code block starts in the language picked last.
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type('Get-Item');
  await endUndoStep(page);
  expect(await blocksAfter(page, before)).toEqual([
    'codeBlock | powershell | if (a) {\nrun();',
    'paragraph | Sau khối mã',
    'codeBlock | powershell | Get-Item',
  ]);
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect(await blocksAfter(page, before)).toEqual([
    'codeBlock | powershell | if (a) {\nrun();',
    'paragraph | Sau khối mã',
    'codeBlock | powershell | Get-Item',
  ]);
});

test('code pasted from Markdown, web pages, chat apps and VS Code becomes code blocks', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blockCount(page)) - 1;
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  // Markdown text: "js" is an alias, which BlockNote alone stored and then failed on.
  // After each paste the caret is in the new code block: ArrowDown leaves it for a new line.
  const leave = async () => {
    await page.keyboard.press('Control+End');
    await page.keyboard.press('ArrowDown');
  };
  await pasteFormats(page, { 'text/plain': '```js\nlet a = 1;\n```' });
  await leave();
  // A chat app: a header and a Copy button inside the <pre>.
  await pasteFormats(page, {
    'text/plain': 'print(1)',
    'text/html':
      '<pre><div><div>python</div><div><button>Copy</button></div><div><code class="language-python"><span>print</span>(1)\n</code></div></div></pre>',
  });
  await leave();
  // GitHub: a bare <pre> in a wrapper naming the language.
  await pasteFormats(page, {
    'text/plain': 'fn main() {}',
    'text/html':
      '<div class="highlight highlight-source-rust"><pre><span class="pl-k">fn</span> main() {}</pre></div>',
  });
  await leave();
  // VS Code: the language from its own format, the code escaped.
  await pasteFormats(page, {
    'text/plain': 'const a = <A />;',
    'text/html': '<div style="white-space: pre;"><div><span>const a = </span></div></div>',
    'vscode-editor-data': '{"version":1,"mode":"typescriptreact"}',
  });
  await leave();
  // A Markdown file in VS Code: read as Markdown, fences included.
  await pasteFormats(page, {
    'text/plain': '## Ghi chú\n\n~~~bash\nls -la\n~~~',
    'vscode-editor-data': '{"version":1,"mode":"markdown"}',
  });
  // Inside a code block (the caret is in the last one), a paste is the text as it came.
  await pasteFormats(page, {
    'text/plain': '\n```md\n# not a heading\n```',
    'text/html': '<pre><code class="language-md"># x</code></pre>',
  });
  await endUndoStep(page);

  const pasted = await blocksAfter(page, before);
  expect(pasted.filter((block) => !block.startsWith('paragraph'))).toEqual([
    'codeBlock | javascript | let a = 1;',
    'codeBlock | python | print(1)',
    'codeBlock | rust | fn main() {}',
    'codeBlock | tsx | const a = <A />;',
    'heading | Ghi chú',
    'codeBlock | shellscript | ls -la\n```md\n# not a heading\n```',
  ]);

  expect(errors).toEqual([]);
  await waitForSaved(page);
});

test('"Wrap" is on by default; turned off, long lines of that block scroll; undo and reload', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type(`echo ${'very-long-argument '.repeat(20)}`);
  await endUndoStep(page);

  const content = page.locator('.bn-editor [data-content-type="codeBlock"]').last();
  const pre = content.locator('pre');
  const overflows = () => pre.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  // As in Notion, a code block wraps long lines until told not to.
  expect(await overflows()).toBe(false);

  await pre.hover();
  await expect(page.getByTestId('code-wrap')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('code-wrap').click();
  await expect(content).toHaveAttribute('data-wrap', 'false');
  await expect(page.getByTestId('code-wrap')).toHaveAttribute('aria-pressed', 'false');
  expect(await overflows()).toBe(true);

  // One undo step, like any other change to the block.
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  await expect(content).not.toHaveAttribute('data-wrap', 'false');
  await page.keyboard.press('Control+y');
  await expect(content).toHaveAttribute('data-wrap', 'false');
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  const reloaded = page.locator('.bn-editor [data-content-type="codeBlock"]').last();
  await expect(reloaded).toHaveAttribute('data-wrap', 'false');
  expect(await reloaded.locator('pre').evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(
    true,
  );
});
