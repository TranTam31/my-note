// Equations as Notion has them (PLAN.md P11.5): block equations from the slash menu, edited in a
// source popup and drawn with KaTeX; inline equations from `$$…$$` and Ctrl+Shift+E; plain pastes
// into a source; and equation boxes stored by an earlier version opening as equations (P11.12).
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

/** Each block's type and source: an equation's TeX, a text block's text with `[tex]` for inline ones. */
function blocks(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.bn-editor .bn-block-content')].map((content) => {
      const type = content.getAttribute('data-content-type') ?? '';
      if (type === 'equation') {
        return `equation ${content.querySelector('.bn-source-block-popup code')?.textContent ?? ''}`;
      }
      const inline = content.querySelector('.bn-inline-content');
      let text = '';
      const walk = (node: Node) => {
        for (const child of node.childNodes) {
          if (child instanceof HTMLElement && child.matches('[data-testid="equation-inline"]')) {
            text += `[${child.querySelector('.bn-source-block-popup code')?.textContent ?? ''}]`;
          } else if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent;
          } else {
            walk(child);
          }
        }
      };
      if (inline) walk(inline);
      return `${type} ${text}`.trim();
    }),
  );
}

const popupOpen = (page: Page) => page.locator('.bn-preview-with-source-popup[data-open="true"]');

/** A new line above "after", the caret on it, ready for a slash command. */
async function startLine(page: Page): Promise<number> {
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('after');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  return (await blocks(page)).length - 2;
}

test('the slash menu makes a block equation; its popup edits the TeX; it is drawn and kept', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  const before = await startLine(page);

  await page.keyboard.type('/block equation');
  await expect(page.getByRole('option', { name: /Block equation/ })).toBeVisible();
  await page.keyboard.press('Enter');
  // The popup opens at once; Enter closes it and the KaTeX drawing shows.
  await expect(popupOpen(page)).toHaveCount(1);
  await page.keyboard.type('\\frac{1}{2}');
  await page.keyboard.press('Enter');
  await expect(popupOpen(page)).toHaveCount(0);
  const block = page.getByTestId('equation-block');
  await expect(block.locator('.katex')).toHaveCount(1);
  expect((await blocks(page)).slice(before)).toEqual(['equation \\frac{1}{2}', 'paragraph after']);
  await endUndoStep(page);

  // A click opens it again; Shift+Enter adds a line; an error keeps the last drawing.
  await block.locator('.bn-preview-container').click();
  await expect(popupOpen(page)).toHaveCount(1);
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('+ \\sqrt{');
  await expect(page.locator('.bn-code-block-source-error')).toBeVisible();
  await expect(block.locator('.katex')).toHaveCount(1);
  await page.keyboard.type('x}');
  await expect(page.locator('.bn-code-block-source-error')).toBeHidden();
  // Escape closes it without selecting the block.
  await page.keyboard.press('Escape');
  await expect(popupOpen(page)).toHaveCount(0);
  await expect(page.locator('[data-role="main"]')).not.toHaveAttribute('data-block-selection', /./);
  expect((await blocks(page)).slice(before)).toEqual([
    'equation \\frac{1}{2}\n+ \\sqrt{x}',
    'paragraph after',
  ]);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before)[0]).toBe('equation \\frac{1}{2}');
  await page.keyboard.press('Control+y');
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect((await blocks(page)).slice(before)).toEqual([
    'equation \\frac{1}{2}\n+ \\sqrt{x}',
    'paragraph after',
  ]);
  await expect(page.getByTestId('equation-block').locator('.katex')).toHaveCount(1);
});

test('$$…$$ and Ctrl+Shift+E make inline equations; pastes into a source stay plain', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blocks(page)).length - 1;

  // Typed between $$: an inline equation, the caret after it; undo gives back the dollars.
  await page.keyboard.type('Pythagoras: $$a^2+b^2=c^2$$');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Pythagoras: [a^2+b^2=c^2]']);
  await expect(page.getByTestId('equation-inline').locator('.katex')).toHaveCount(1);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Pythagoras: $$a^2+b^2=c^2$$']);
  await page.keyboard.press('Control+y');
  await endUndoStep(page);

  // Selected text becomes an equation with Ctrl+Shift+E; its popup is open on its source.
  await page.keyboard.type(' and x_1');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Control+Shift+e');
  await expect(popupOpen(page)).toHaveCount(1);
  // A paste into the source is the text as it came, on one line (not read as Markdown).
  await pasteFormats(page, { 'text/plain': '+ *y*\n+ z' });
  expect((await blocks(page)).slice(before)).toEqual([
    'paragraph Pythagoras: [a^2+b^2=c^2] and [x_1+ *y* + z]',
  ]);
  await page.keyboard.press('Escape');
  await expect(popupOpen(page)).toHaveCount(0);
  await expect(page.locator('[data-role="main"]')).not.toHaveAttribute('data-block-selection', /./);
  await waitForSaved(page);

  await page.reload();
  await waitForWorkspace(page);
  expect((await blocks(page)).slice(before)).toEqual([
    'paragraph Pythagoras: [a^2+b^2=c^2] and [x_1+ *y* + z]',
  ]);
  await expect(page.getByTestId('equation-inline').locator('.katex')).toHaveCount(2);
});

test('equation boxes stored by an earlier version open as drawn block equations', async () => {
  const tex = '\\boxed{\\mathbf{u}\\cdot\\mathbf{v}\n=u_1v_1+u_2v_2}';
  const profile = preparedProfile((ws) => {
    const pageId = addPage(ws, ws.rootId, 'Toán');
    applyChanges(ws.db, {
      batchId: randomUUID(),
      rootId: pageId,
      changes: [
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'fallback',
          parentId: pageId,
          sortKey: 'a0',
          props: { sourceSystem: 'notion', sourceType: 'equation', text: tex, source: { id: 'n' } },
          content: null,
        },
      ],
    });
    // As an earlier version left it: no upgrade recorded.
    ws.sqlite.prepare("DELETE FROM meta WHERE key = 'fallback_upgrade_version'").run();
  });
  launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await page.getByTestId('sidebar-link').filter({ hasText: 'Toán' }).click();
    await expectMainPage(page, 'Toán');
    const view = mainView(page);
    await expect(view.getByTestId('fallback-block')).toHaveCount(0);
    await expect(view.getByTestId('equation-block').locator('.katex')).toHaveCount(1);
    expect(await blocks(page)).toContain(`equation ${tex}`);
  } finally {
    await launched.close();
    launched = null;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** The open source's caret or selection, as character offsets into its text. */
function sourceSelection(page: Page): Promise<{ from: number; to: number } | null> {
  return page.evaluate(() => {
    const code = document.querySelector(
      '.bn-preview-with-source-popup[data-open="true"] .bn-source-block-popup code',
    );
    const selection = getSelection();
    if (!code || !selection?.anchorNode || !code.contains(selection.anchorNode)) return null;
    const offset = (node: Node, at: number) => {
      const range = document.createRange();
      range.setStart(code, 0);
      range.setEnd(node, at);
      return range.toString().length;
    };
    const a = offset(selection.anchorNode, selection.anchorOffset);
    const b = offset(selection.focusNode!, selection.focusOffset);
    return { from: Math.min(a, b), to: Math.max(a, b) };
  });
}

/** Clicks just left of the middle of character `index` of the open source: the caret goes before it. */
async function clickSourceChar(page: Page, index: number): Promise<void> {
  const point = await page.evaluate((at) => {
    const code = document.querySelector(
      '.bn-preview-with-source-popup[data-open="true"] .bn-source-block-popup code',
    )!;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let left = at;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent!.length;
      if (left < length) {
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const box = range.getBoundingClientRect();
        return { x: box.left + box.width * 0.3, y: box.top + box.height / 2 };
      }
      left -= length;
    }
    throw new Error('no such character');
  }, index);
  await page.mouse.click(point.x, point.y);
}

/** Presses a key `count` times. */
async function press(page: Page, key: string, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await page.keyboard.press(key);
}

test('$$ typed around existing text, inline code included, makes an inline equation', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  const before = (await blocks(page)).length - 1;

  // TeX copied as inline code (or imported as code before inline equations existed).
  await pasteFormats(page, {
    'text/html': '<p>Norm <code>\\|\\mathbf{u}\\|</code> here</p>',
    'text/plain': 'Norm \\|\\mathbf{u}\\| here',
  });
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Norm \\|\\mathbf{u}\\| here']);

  // Notion's way: `$$` before the text, then `$$` after it.
  await page.keyboard.press('Home');
  await press(page, 'ArrowRight', 'Norm '.length);
  await page.keyboard.type('$$');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Norm $$\\|\\mathbf{u}\\| here']);
  await page.keyboard.press('End');
  await press(page, 'ArrowLeft', ' here'.length);
  await page.keyboard.type('$$');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Norm [\\|\\mathbf{u}\\|] here']);
  await expect(page.getByTestId('equation-inline').locator('.katex')).toHaveCount(1);

  // Undo gives back what was typed; redo makes the equation again.
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Norm $$\\|\\mathbf{u}\\|$$ here']);
  await page.keyboard.press('Control+y');
  expect((await blocks(page)).slice(before)).toEqual(['paragraph Norm [\\|\\mathbf{u}\\|] here']);
  await waitForSaved(page);

  // Never inside a code block.
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type('echo $$x$$');
  expect((await blocks(page)).at(-1)).toBe('codeBlock echo $$x$$');
});

test('opening a source selects it all; a click in it puts the caret there; TeX is coloured', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await startLine(page);
  await page.keyboard.type('/block equation');
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\frac{a}{b} + cdefghij');
  await page.keyboard.press('Enter');
  const block = page.getByTestId('equation-block');
  const source = block.locator('.bn-source-block-popup code');
  await expect(block.locator('.katex')).toHaveCount(1);
  await endUndoStep(page);

  // A click on the drawing opens the source with all of it selected; a paste replaces it.
  await block.locator('.bn-preview-container').click();
  await expect(popupOpen(page)).toHaveCount(1);
  await expect.poll(() => sourceSelection(page)).toEqual({ from: 0, to: 22 });
  await pasteFormats(page, { 'text/plain': '\\sqrt{x} + abcdefgh' });
  await expect(source).toHaveText('\\sqrt{x} + abcdefgh');

  // Clicks land on the character under the mouse.
  for (const index of [3, 9, 14]) {
    await clickSourceChar(page, index);
    await expect.poll(() => sourceSelection(page)).toEqual({ from: index, to: index });
  }
  await page.keyboard.type('Z');
  await expect(source).toHaveText('\\sqrt{x} + abcZdefgh');

  // Commands, braces and letters are coloured differently (Shiki's TeX grammar).
  const colours = () =>
    source.evaluate((code) => {
      const seen = new Set<string>();
      code.querySelectorAll('span').forEach((span) => {
        if (span.children.length === 0) seen.add(getComputedStyle(span).color);
      });
      return seen.size;
    });
  await expect.poll(colours).toBeGreaterThan(1);
  await page.keyboard.press('Escape');
  await expect(popupOpen(page)).toHaveCount(0);

  // Enter on the selected block opens it with everything selected too.
  await block.locator('.bn-preview-container').click();
  await expect(popupOpen(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(popupOpen(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(popupOpen(page)).toHaveCount(1);
  await expect.poll(() => sourceSelection(page)).toEqual({ from: 0, to: 20 });
  await page.keyboard.press('Escape');

  // Inline: a click on the drawing selects its source; a click inside places the caret.
  await focusEnd(page);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Then $$x_1 + y_2 + z$$ ends');
  const inline = page.getByTestId('equation-inline').last();
  await expect(inline.locator('.katex')).toHaveCount(1);
  await endUndoStep(page);
  await inline.locator('.bn-preview-container').click();
  await expect(popupOpen(page)).toHaveCount(1);
  await expect.poll(() => sourceSelection(page)).toEqual({ from: 0, to: 13 });
  for (const index of [2, 8]) {
    await clickSourceChar(page, index);
    await expect.poll(() => sourceSelection(page)).toEqual({ from: index, to: index });
  }
  await page.keyboard.type('Q');
  await expect(inline.locator('.bn-source-block-popup code')).toHaveText('x_1 + y_Q2 + z');
});
