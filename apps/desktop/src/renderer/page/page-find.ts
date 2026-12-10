// Find in a note page (PLAN.md P13.5, ARCHITECTURE.md §9.2): the matches of the find bar's query
// in the page's text, drawn with the CSS Custom Highlight API. Nothing is written into
// BlockNote's DOM (its redraws would undo it, and ProseMirror would read it as an edit).
import { findInText, type parseFindQuery } from '../ui/find/match';
import { pinchScale, shownRect } from '../ui/zoom/css-zoom';

type Query = ReturnType<typeof parseFindQuery>;

/** Every match yellow; the current one orange (styles/base.css). */
export const FIND_HIGHLIGHT = 'mynote-find';
export const FIND_CURRENT_HIGHLIGHT = 'mynote-find-current';

/**
 * Where a page's text is: block text (inline content, code included) and table cells. Not the
 * title (an input, which highlights cannot reach), database views (islands with their own
 * controls) or what the editor draws besides the text: an equation's rendering and hidden source,
 * buttons, a mention's card.
 */
const TEXT_HOME = '.bn-inline-content, td, th';
const SKIP =
  '.katex, .bn-source-block-popup, [data-mynote-island], button, select, [contenteditable="false"]';

interface Piece {
  node: Text;
  /** Where the node's text starts in its run. */
  start: number;
}

/** A run of text that a match may cross: one block's text, or one table cell's. */
interface Run {
  text: string;
  pieces: Piece[];
}

function runs(editor: HTMLElement): Run[] {
  const out: Run[] = [];
  let home: Element | null = null;
  let run: Run | null = null;
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue) return NodeFilter.FILTER_REJECT;
      const skipped = parent.closest(SKIP);
      if (skipped && editor.contains(skipped)) return NodeFilter.FILTER_REJECT;
      return parent.closest(TEXT_HOME) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const nodeHome = node.parentElement!.closest(TEXT_HOME);
    if (nodeHome !== home || !run) {
      home = nodeHome;
      run = { text: '', pieces: [] };
      out.push(run);
    }
    run.pieces.push({ node, start: run.text.length });
    run.text += node.nodeValue!;
  }
  return out;
}

/** The node and offset of a position in a run; `end` prefers the node the position ends. */
function at(run: Run, position: number, end: boolean): { node: Text; offset: number } {
  let found = run.pieces[0]!;
  for (const piece of run.pieces) {
    if (end ? piece.start < position : piece.start <= position) found = piece;
    else break;
  }
  return { node: found.node, offset: position - found.start };
}

/** The matches of `query` in the page's text, in reading order. */
export function findInPage(editor: HTMLElement, query: Query): Range[] {
  if (query.length === 0) return [];
  const out: Range[] = [];
  for (const run of runs(editor)) {
    for (const [start, end] of findInText(run.text, query)) {
      const from = at(run, start, false);
      const to = at(run, end, true);
      const range = document.createRange();
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset);
      out.push(range);
    }
  }
  return out;
}

export function drawFindHighlights(matches: readonly Range[], current: Range | null): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...matches));
  if (current) CSS.highlights.set(FIND_CURRENT_HIGHLIGHT, new Highlight(current));
  else CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
}

export function clearFindHighlights(): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  CSS.highlights.delete(FIND_HIGHLIGHT);
  CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
}

/** The first match that starts below the top of what is shown, else the first: where to begin. */
export function firstShownMatch(matches: readonly Range[], scroller: HTMLElement): number {
  const top = shownRect(scroller).top;
  const index = matches.findIndex((range) => range.getBoundingClientRect().top >= top);
  return index < 0 ? 0 : index;
}

/**
 * Opens the closed toggles around a match, through their own buttons so the state is saved as a
 * click would save it. True when one was opened (the match is laid out a frame later).
 */
export function openTogglesAround(range: Range, editor: HTMLElement): boolean {
  const closed: HTMLElement[] = [];
  for (
    let element = range.startContainer.parentElement;
    element && element !== editor;
    element = element.parentElement
  ) {
    if (!element.classList.contains('bn-block-group')) continue;
    const slot = element.parentElement;
    if (!slot?.classList.contains('bn-toggle-slot')) continue;
    const button = slot.parentElement?.querySelector<HTMLElement>(':scope > .bn-toggle-button');
    if (button?.getAttribute('aria-expanded') === 'false') closed.push(button);
  }
  // Outermost first, as the reveal of a search result does.
  for (const button of closed.reverse()) button.click();
  return closed.length > 0;
}

/** Scrolls the page so a match is in view, near the middle, unless it is in view already. */
export function scrollToMatch(range: Range, scroller: HTMLElement): void {
  const rect = range.getBoundingClientRect();
  const shown = shownRect(scroller);
  const margin = 40;
  if (rect.top >= shown.top + margin && rect.bottom <= shown.bottom - margin) return;
  const middle = (shown.top + shown.bottom) / 2;
  // The scroll area's own pixels are magnified when the page is pinched (P13.4).
  scroller.scrollTop += (rect.top + rect.height / 2 - middle) / pinchScale(scroller);
}

/** Escape: the bar closes and the current match is selected in the editor, ready to type over. */
export function selectMatch(range: Range, editor: HTMLElement): void {
  editor.focus({ preventScroll: true });
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
