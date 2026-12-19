// Where a study page's chip row folds behind "+N more" (ARCHITECTURE.md §14.6, PLAN.md P15.6).
import { describe, expect, it } from 'vitest';
import {
  chipsThatFit,
  type ChipBox,
} from '../../../apps/desktop/src/renderer/page/terms/chip-fold';

/** Chips of these widths laid out in rows `width` wide with 6 px gaps, 32 px a line. */
function layout(widths: number[], width: number): ChipBox[] {
  const out: ChipBox[] = [];
  let left = 0;
  let top = 0;
  for (const w of widths) {
    if (left > 0 && left + w > width) {
      left = 0;
      top += 32;
    }
    out.push({ offsetTop: top, offsetLeft: left, offsetWidth: w });
    left += w + 6;
  }
  return out;
}

const more = { offsetTop: 0, offsetLeft: 0, offsetWidth: 70 };

describe('chipsThatFit', () => {
  it('keeps every chip when they fit on two lines', () => {
    expect(chipsThatFit(layout([100, 100, 100, 100], 300), more, 300)).toBeNull();
    expect(chipsThatFit([], more, 300)).toBeNull();
  });

  it('folds after the second line, leaving room for the button', () => {
    // Lines: [0, 1] [2, 3] [4, 5]; chip 3 ends at 206, so a 70 px button fits after it.
    const chips = layout([100, 100, 100, 100, 100, 100], 300);
    expect(chipsThatFit(chips, more, 300)).toBe(4);
    // A 100 px button does not (206 + 6 + 100 > 300): chip 3 goes behind it too.
    expect(chipsThatFit(chips, { ...more, offsetWidth: 100 }, 300)).toBe(3);
  });

  it('never drops chips from the first line', () => {
    const chips = layout([290, 290, 290], 300);
    expect(chipsThatFit(chips, more, 300)).toBe(1);
  });
});
