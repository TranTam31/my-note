import { expect, type Page } from '@playwright/test';

export interface ShownBlock {
  id: string;
  text: string;
  depth: number;
}

/** Blocks as BlockNote renders them, in document order, with their IDs and nesting depth. */
export function shownBlocks(page: Page): Promise<ShownBlock[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.bn-editor [data-node-type="blockOuter"]')].map(
      (outer) => {
        let depth = 0;
        for (let p = outer.parentElement; p; p = p.parentElement) {
          if (p.getAttribute('data-node-type') === 'blockOuter') depth += 1;
        }
        // The block's own content comes before its children (toggles wrap both in a frame).
        const content = outer.querySelector<HTMLElement>(
          ':scope > [data-node-type="blockContainer"] .bn-block-content .bn-inline-content',
        );
        // An empty paragraph renders a lone line break.
        const text = (content?.innerText ?? '').replace(/\n$/, '');
        return { id: outer.getAttribute('data-id') ?? '', text, depth };
      },
    ),
  );
}

export async function waitForWorkspace(page: Page): Promise<void> {
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('.bn-editor[contenteditable="true"]')).toBeVisible();
}

/** Waits for the save acknowledgement (the status only says Saved after it, §8.4). */
export async function waitForSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', {
    timeout: 10_000,
  });
}

/** Puts the caret at the end of the last block. */
export async function focusEnd(page: Page): Promise<void> {
  await page
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .last()
    .locator('.bn-inline-content')
    .click();
  await page.keyboard.press('End');
}

/** ProseMirror merges edits less than 500 ms apart into one undo step (§8.6). */
export function endUndoStep(page: Page): Promise<void> {
  return page.waitForTimeout(600);
}

/** A paste event carrying these formats, as Notion or a spreadsheet would put them on the clipboard. */
export async function pasteFormats(page: Page, formats: Record<string, string>): Promise<void> {
  await page.evaluate((data) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, formats);
}
