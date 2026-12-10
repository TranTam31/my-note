// Selecting blocks with a box (PLAN.md P11.8, ARCHITECTURE.md §3.2). A press where there is no text
// (the margins beside the text column, below the last block, the gap beside a short block or
// between columns) and a drag draw a translucent box; every block the box touches is selected
// while the mouse moves, and the view scrolls near its top and bottom edges. With Shift held from
// the press, the blocks the box touches flip against the selection the drag started from. A press
// and release without moving clears the selection (and, inside the editor, puts the caret there).
import { SideMenuExtension } from '@blocknote/core/extensions';
import { TextSelection } from 'prosemirror-state';
import { flipBlocks } from './block-selection';
import type { BlockSelectionController } from './selection-controller';
import type { MyNoteEditor } from '../schema';
import { pinchScale, shownRect } from '../../ui/zoom/css-zoom';

/** How far the mouse moves before a press becomes a box (a click stays a click). */
const DRAG_THRESHOLD = 4;
const AUTOSCROLL_EDGE = 48;
const AUTOSCROLL_MAX_STEP = 18;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const intersects = (a: Rect, b: Rect) =>
  a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;

/** Things a press acts on by itself: text, controls, handles, islands, the column resizer. */
const OWN_PRESS = [
  'input',
  'textarea',
  'select',
  'button',
  'a',
  'label',
  '[role="button"]',
  '[role="menu"]',
  '[contenteditable="true"]:not(.bn-editor)',
  '[data-mynote-island]',
  '[data-no-box-select]',
  '.bn-side-menu',
  '.bn-block-content',
].join(', ');

/**
 * Whether a press may start a box: in the page's scroll area or the editor, on nothing that takes
 * the press itself. Outside the editor only the page's own empty area counts (not its header or
 * the backlinks, whose text is selectable).
 */
export function startsBox(
  target: Element | null,
  scroller: HTMLElement,
  container: HTMLElement,
): boolean {
  if (!target || !scroller.contains(target) || target.closest(OWN_PRESS)) return false;
  if (container.contains(target)) return true;
  return target === scroller || target.parentElement === scroller;
}

/**
 * A block's own line: its content without its children. Framed blocks (toggles, callouts) draw
 * their children inside the content, so it stops where the first child starts. Null when the block
 * is not shown (inside a closed toggle).
 */
function ownRect(outer: HTMLElement): Rect | null {
  const content =
    outer.querySelector<HTMLElement>(':scope > .bn-block > .bn-block-content') ??
    outer.querySelector<HTMLElement>(':scope > .bn-block');
  if (!content) return null;
  const box = content.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  const child = content.querySelector('.bn-block-outer');
  const childTop = child?.getBoundingClientRect().top;
  const bottom = childTop !== undefined && childTop > box.top ? childTop : box.bottom;
  return { left: box.left, top: box.top, right: box.right, bottom };
}

/** A shown block's own line, in the scroll area's content (it does not move while scrolling). */
interface Line extends Rect {
  id: string;
  /** The blocks around it, nearest first. */
  outer: string[];
}

/**
 * Every shown block's own line, measured once when a box starts: nothing moves during the drag
 * but the scroll position, so each frame only compares numbers.
 */
function measureLines(container: HTMLElement, offset: { x: number; y: number }): Line[] {
  const lines: Line[] = [];
  for (const element of container.querySelectorAll<HTMLElement>('.bn-block-outer[data-id]')) {
    if (element.parentElement?.closest('[data-mynote-island]')) continue;
    const own = ownRect(element);
    if (!own) continue;
    const outer: string[] = [];
    for (
      let up = element.parentElement?.closest<HTMLElement>('.bn-block-outer[data-id]');
      up;
      up = up.parentElement?.closest<HTMLElement>('.bn-block-outer[data-id]')
    ) {
      outer.push(up.dataset.id!);
    }
    lines.push({
      id: element.dataset.id!,
      outer,
      left: own.left + offset.x,
      right: own.right + offset.x,
      top: own.top + offset.y,
      bottom: own.bottom + offset.y,
    });
  }
  return lines;
}

/**
 * The blocks a box touches, outermost first: the deepest block whose own line the box touches,
 * unless the box also touches a block around it (that block carries it). Column lists and columns
 * have no line of their own, so their blocks are selected one by one.
 */
export function blocksInBox(lines: readonly Line[], box: Rect): string[] {
  const hit = new Set<string>();
  for (const line of lines) if (intersects(line, box)) hit.add(line.id);
  return lines
    .filter((line) => hit.has(line.id) && !line.outer.some((id) => hit.has(id)))
    .map((line) => line.id);
}

interface Press {
  /** Where the press was, in the scroll area's content (it moves with scrolling). */
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  inEditor: boolean;
  flip: boolean;
  /** The selection when the press happened (what Shift flips against). */
  base: string[];
}

export class BoxSelection {
  private press: Press | null = null;
  private dragging = false;
  private pointer = { x: 0, y: 0 };
  private box: HTMLDivElement | null = null;
  private lines: Line[] = [];
  /** What the box covered when it was last drawn: the selection changes only when this does. */
  private covered = '';
  /** Pointer and scroll position the box was last drawn for. */
  private drawnAt = '';
  private frame = 0;
  private readonly abort = new AbortController();
  private drag: AbortController | null = null;

  constructor(
    private readonly editor: MyNoteEditor,
    private readonly selection: BlockSelectionController,
    private readonly scroller: HTMLElement,
    private readonly container: HTMLElement,
    private readonly boxClass: string,
  ) {
    scroller.addEventListener('mousedown', (e) => this.onPress(e), {
      capture: true,
      signal: this.abort.signal,
    });
  }

  dispose(): void {
    this.finish();
    this.abort.abort();
  }

  private onPress(event: MouseEvent): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!this.editor.isEditable) return;
    if (!startsBox(event.target as Element | null, this.scroller, this.container)) return;
    // Neither ProseMirror nor the browser starts a text selection from here.
    event.preventDefault();
    event.stopPropagation();
    const at = this.toContent(event.clientX, event.clientY);
    this.press = {
      ...at,
      clientX: event.clientX,
      clientY: event.clientY,
      inEditor: this.container.contains(event.target as Node),
      flip: event.shiftKey,
      base: this.selection.ids(),
    };
    this.pointer = { x: event.clientX, y: event.clientY };
    this.drag = new AbortController();
    const signal = this.drag.signal;
    // Before BlockNote's own listener: while the box is out, its handle does not follow the
    // mouse (it hit-tests the page on every move, which made the box lag).
    window.addEventListener(
      'mousemove',
      (e) => {
        if (this.dragging) e.stopPropagation();
        this.onMove(e);
      },
      { signal, capture: true },
    );
    window.addEventListener('mouseup', (e) => this.onRelease(e), { signal });
    window.addEventListener('blur', () => this.finish(), { signal });
  }

  private onMove(event: MouseEvent): void {
    const press = this.press;
    if (!press) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (this.dragging) return; // drawn on the next frame
    const moved = Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY);
    if (moved < DRAG_THRESHOLD) return;
    this.dragging = true;
    this.editor.getExtension(SideMenuExtension)?.hideMenuIfNotFrozen();
    const { origin, scrollX, scrollY } = this.geometry();
    this.lines = measureLines(this.container, {
      x: scrollX - origin.left,
      y: scrollY - origin.top,
    });
    this.covered = '';
    this.box = document.createElement('div');
    this.box.className = this.boxClass;
    this.box.dataset.testid = 'selection-box';
    document.body.appendChild(this.box);
    this.update();
    this.frame = window.requestAnimationFrame(() => this.onFrame());
  }

  private onRelease(event: MouseEvent): void {
    const press = this.press;
    const dragged = this.dragging;
    if (dragged) {
      this.pointer = { x: event.clientX, y: event.clientY };
      this.update();
    }
    this.finish();
    if (!press || dragged) return;
    // A click in empty space: no box. Inside the editor the caret goes there, as a click would.
    this.selection.select(null);
    if (press.inEditor) this.placeCaret(event.clientX, event.clientY);
  }

  /** Once per frame while the box is out: scroll near the edges, then draw if anything moved. */
  private onFrame(): void {
    if (!this.dragging) return;
    this.autoscroll();
    const at = `${this.pointer.x},${this.pointer.y},${this.scroller.scrollTop}`;
    if (at !== this.drawnAt) this.update();
    this.frame = window.requestAnimationFrame(() => this.onFrame());
  }

  private placeCaret(x: number, y: number): void {
    const view = this.editor.prosemirrorView;
    const at = view.posAtCoords({ left: x, top: y });
    if (!at) return;
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
  }

  /** The box from the press to the pointer, kept inside the scroll area, and what it selects. */
  private update(): void {
    const press = this.press;
    const box = this.box;
    if (!press || !this.dragging || !box) return;
    this.drawnAt = `${this.pointer.x},${this.pointer.y},${this.scroller.scrollTop}`;
    const { origin, area, scrollX, scrollY } = this.geometry();
    const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
    // Both corners in the content's coordinates, so the box keeps its start while scrolling.
    const end = this.toContent(
      clamp(this.pointer.x, area.left, area.right),
      clamp(this.pointer.y, area.top, area.bottom),
    );
    const rect: Rect = {
      left: Math.min(press.x, end.x),
      right: Math.max(press.x, end.x),
      top: Math.min(press.y, end.y),
      bottom: Math.max(press.y, end.y),
    };
    // Drawn on the screen, clipped to the scroll area; a transform moves it without layout.
    const top = Math.max(rect.top - scrollY + origin.top, area.top);
    const bottom = Math.min(rect.bottom - scrollY + origin.top, area.bottom);
    const left = rect.left - scrollX + origin.left;
    box.style.transform = `translate(${left}px, ${top}px)`;
    box.style.width = `${rect.right - rect.left}px`;
    box.style.height = `${Math.max(0, bottom - top)}px`;

    const covered = blocksInBox(this.lines, rect);
    const key = covered.join(' ');
    if (key === this.covered) return;
    this.covered = key;
    const { doc, rootId } = this.selection;
    this.selection.selectIds(press.flip ? flipBlocks(doc, rootId, press.base, covered) : covered, {
      scroll: false,
    });
  }

  /** Near the top or bottom edge of the scroll area, the view scrolls (faster nearer the edge). */
  private autoscroll(): void {
    const { area } = this.geometry();
    const above = area.top + AUTOSCROLL_EDGE - this.pointer.y;
    const below = this.pointer.y - (area.bottom - AUTOSCROLL_EDGE);
    const speed = (depth: number) =>
      Math.ceil((Math.min(depth, AUTOSCROLL_EDGE) / AUTOSCROLL_EDGE) * AUTOSCROLL_MAX_STEP);
    if (above > 0) this.scroller.scrollTop -= speed(above);
    else if (below > 0) this.scroller.scrollTop += speed(below);
  }

  private finish(): void {
    window.cancelAnimationFrame(this.frame);
    this.drag?.abort();
    this.drag = null;
    this.box?.remove();
    this.box = null;
    this.lines = [];
    this.press = null;
    this.dragging = false;
  }

  private toContent(x: number, y: number): { x: number; y: number } {
    const { origin, scrollX, scrollY } = this.geometry();
    return { x: x - origin.left + scrollX, y: y - origin.top + scrollY };
  }

  /**
   * The content's coordinates are screen pixels from the scroll area's top-left corner, scrolled
   * to the top. A pinched page (PLAN.md P13.4) draws the area scaled, so its scroll offsets are
   * scaled too, and only the part inside its frame is on screen.
   */
  private geometry() {
    const scale = pinchScale(this.scroller);
    return {
      origin: this.scroller.getBoundingClientRect(),
      area: shownRect(this.scroller),
      scrollX: this.scroller.scrollLeft * scale,
      scrollY: this.scroller.scrollTop * scale,
    };
  }
}
