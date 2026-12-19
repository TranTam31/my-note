// Where a study page's chip row folds (ARCHITECTURE.md §14.6): past two lines, behind "+N more".
// Reads positions from a hidden copy of the row holding every chip, then the button.

/** What is read from a laid-out chip (an `HTMLElement` in the page). */
export interface ChipBox {
  offsetTop: number;
  offsetLeft: number;
  offsetWidth: number;
}

export const FOLD_LINES = 2;
export const CHIP_GAP = 6;

/**
 * How many chips stay on the first lines with room for the "+N more" button after them; null when
 * every chip fits.
 */
export function chipsThatFit(
  chips: readonly ChipBox[],
  more: ChipBox,
  width: number,
  lines = FOLD_LINES,
): number | null {
  if (chips.length === 0) return null;
  const tops = [...new Set(chips.map((chip) => chip.offsetTop))].sort((a, b) => a - b);
  if (tops.length <= lines) return null;
  const last = tops[lines - 1]!;
  let fit = chips.findIndex((chip) => chip.offsetTop > last);
  // The button goes on the last line after the chips kept: drop chips until it fits there.
  while (fit > 0) {
    const chip = chips[fit - 1]!;
    if (chip.offsetTop < last) break;
    if (chip.offsetLeft + chip.offsetWidth + CHIP_GAP + more.offsetWidth <= width) break;
    fit -= 1;
  }
  return fit;
}
