// The Journal's weeks view shows one week at a time (§14.3): going to another week the way a person
// does, through the month button's panel.
import { monthKey, weekMonth } from '@mynote/model';
import { expect, type Page } from '@playwright/test';

/** Opens the week starting on `weekStart` from the month button's panel. */
export async function goToWeek(page: Page, weekStart: string): Promise<void> {
  const { year, month } = weekMonth(weekStart);
  await page.getByTestId('journal-month-button').click();
  const chooser = page.getByTestId('week-chooser');
  await chooser
    .locator(`[data-testid="chooser-month"][data-month="${monthKey(year, month)}"]`)
    .click();
  await chooser.locator(`[data-testid="chooser-week"][data-week-start="${weekStart}"]`).click();
  await expect(chooser).toHaveCount(0);
  await expect(page.locator('[data-testid="main-view"]')).toHaveAttribute(
    'data-week-start',
    weekStart,
  );
}
