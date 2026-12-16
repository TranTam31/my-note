// Topic chips at the end of a tagged block's line (PLAN.md P14.6, ARCHITECTURE.md §14.3), drawn by
// style rules, never in BlockNote's DOM. BlockNote shows the `topics` prop as `data-topics` on the
// block's content (IDs joined by spaces), so a rule per topic selects the blocks carrying it.
// One pseudo-element can hold one box, so a block's topics share one chip: their names in the
// tree's order, coloured as the first of them. Every block's content resets the variables, so a
// block inside a tagged callout or toggle shows nothing of its parent's.
import { topicOutline, type Topic } from '@mynote/model';
import { drawScale } from '../ui/zoom/css-zoom';

/** A CSS string literal. */
function cssString(text: string): string {
  return `"${text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\n\r\f]/g, ' ')}"`;
}

/** The chip's box (design/journal.html `.tchip`); the colours come from the topic's rule. */
const CHIP_STYLE = [
  'height: 19px',
  'margin-left: 6px',
  'padding: 0 3px 0 6px',
  'border-radius: 4px',
  'background: var(--mn-chip-bg)',
  'color: var(--mn-chip-tx)',
  'font-size: 12px',
  'font-weight: 500',
  'line-height: 19px',
  'vertical-align: 1px',
  'white-space: nowrap',
  'cursor: pointer',
  'user-select: none',
].join('; ');

/** The style rules that draw the chips for these topics; empty when there are none. */
export function topicChipRules(topics: readonly Topic[]): string {
  if (topics.length === 0) return '';
  const ordered = topicOutline(topics).map((entry) => entry.topic);
  const names = ordered.map((_, index) => `--mn-t${index}`);
  const reset = names.map((name) => `${name}: "";`).join(' ');
  // Later rules win: the first topic in the tree's order is written last and gives the colour.
  const tagged = ordered
    .map(
      (topic, index) =>
        `.bn-block-content[data-topics~="${topic.id}"] { --mn-chip: inline-block; ${names[index]}: ${cssString(`#\u2009${topic.name}\u2002`)}; --mn-chip-bg: var(--c-${topic.color}-bg); --mn-chip-tx: var(--c-${topic.color}-tx); }`,
    )
    .reverse()
    .join('\n');
  return [
    `.bn-block-content { --mn-chip: none; ${reset} }`,
    tagged,
    `.bn-block-content[data-topics] .bn-inline-content::after { content: ${names.map((n) => `var(${n})`).join(' ')}; display: var(--mn-chip); ${CHIP_STYLE} }`,
    // Table cells hold inline content of their own: the chip would show in every cell.
    `.bn-block-content[data-content-type="table"][data-topics] .bn-inline-content::after { display: none; }`,
  ].join('\n');
}

/**
 * Whether a press at (x, y) on a block's inline content lands on its chip: the pseudo-element
 * sits right after the last line of text, so its box is measured from there.
 */
export function onTopicChip(inline: HTMLElement, x: number, y: number): DOMRect | null {
  const style = getComputedStyle(inline, '::after');
  if (style.display === 'none' || style.content === 'none' || style.content === '""') return null;
  const width = parseFloat(style.width);
  if (!(width > 0)) return null;
  const range = document.createRange();
  range.selectNodeContents(inline);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const box = inline.getBoundingClientRect();
  const last = rects.at(-1);
  const scale = drawScale(inline);
  const left = (last ? last.right : box.left) + parseFloat(style.marginLeft || '0') * scale;
  const top = last ? last.top : box.top;
  const bottom = last ? last.bottom : box.bottom;
  const right = left + width * scale;
  if (x < left - 1 || x > right + 1 || y < top - 2 || y > bottom + 2) return null;
  return new DOMRect(left, top, right - left, bottom - top);
}
