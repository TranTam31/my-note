// Dragging blocks by their handle (PLAN.md P4.4, P11.7, P11.8), with mouse events instead of the
// browser's drag and drop. On Windows a native drag runs in the system's drag loop, which sends
// the page no wheel events: the page could not be scrolled with the wheel while dragging. Notion
// drags with mouse events too. A press on the handle and a move past a few pixels start the drag:
// the selected blocks (or the handle's block) follow the mouse as a faded copy, a line shows where
// they will land (upright beside a block, which makes columns), the view scrolls near its top and
// bottom edges and with the wheel, Escape cancels, and the release moves them in one undo step.
import { SideMenuExtension } from '@blocknote/core/extensions';
import { drawScale } from '../../ui/zoom/css-zoom';
import { applyDrop, dropAt, type Drop } from '../columns';
import { canEdit } from '../page-lock';
import type { MyNoteEditor } from '../schema';
import type { BlockSelectionController } from './selection-controller';

const DRAG_THRESHOLD = 4;
const AUTOSCROLL_EDGE = 60;
const AUTOSCROLL_MAX_STEP = 20;
/** At most this many blocks are copied into the faded preview. */
const PREVIEW_BLOCKS = 6;

export interface BlockDragClasses {
  preview: string;
  indicator: string;
}

interface Press {
  x: number;
  y: number;
  blockId: string;
}

export class BlockDrag {
  private press: Press | null = null;
  private ids: string[] = [];
  private dragging = false;
  private pointer = { x: 0, y: 0 };
  /** Where the preview's corner sits from the pointer. */
  private grab = { x: 0, y: 0 };
  private preview: HTMLElement | null = null;
  private indicator: HTMLElement | null = null;
  private drop: Drop | null = null;
  private drawnAt = '';
  private frame = 0;
  private readonly abort = new AbortController();
  private drag: AbortController | null = null;

  constructor(
    private readonly editor: MyNoteEditor,
    private readonly selection: BlockSelectionController,
    private readonly container: HTMLElement,
    private readonly scroller: HTMLElement | null,
    private readonly classes: BlockDragClasses,
  ) {
    const signal = this.abort.signal;
    container.addEventListener('mousedown', (e) => this.onPress(e), { capture: true, signal });
    // The browser's own drag never starts from a handle (BlockNote marks it draggable).
    container.addEventListener(
      'dragstart',
      (e) => {
        if (!(e.target as HTMLElement | null)?.closest?.('.bn-side-menu')) return;
        e.preventDefault();
        e.stopPropagation();
      },
      { capture: true, signal },
    );
  }

  dispose(): void {
    this.finish();
    this.abort.abort();
  }

  private onPress(event: MouseEvent): void {
    if (event.button !== 0 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const target = event.target as HTMLElement | null;
    // A locked page's blocks stay where they are (§6.3): the handle only selects and opens its menu.
    if (!target?.closest('.bn-side-menu [draggable="true"]') || !canEdit(this.editor)) return;
    const block = this.editor.getExtension(SideMenuExtension)?.store.state?.block;
    if (!block) return;
    // No preventDefault: a click without moving still opens the block menu.
    this.press = { x: event.clientX, y: event.clientY, blockId: block.id };
    this.pointer = { x: event.clientX, y: event.clientY };
    this.drag = new AbortController();
    const signal = this.drag.signal;
    window.addEventListener(
      'mousemove',
      (e) => {
        // While dragging, BlockNote's handle does not follow the mouse.
        if (this.dragging) e.stopPropagation();
        this.onMove(e);
      },
      { capture: true, signal },
    );
    window.addEventListener('mouseup', (e) => this.onRelease(e), { capture: true, signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.dragging || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        this.finish();
      },
      { capture: true, signal },
    );
    window.addEventListener('blur', () => this.finish(), { signal });
  }

  private onMove(event: MouseEvent): void {
    const press = this.press;
    if (!press) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (this.dragging) return; // drawn on the next frame
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return;
    this.start(press);
  }

  private start(press: Press): void {
    const selected = this.selection.ids();
    this.ids = selected.includes(press.blockId) ? selected : [press.blockId];
    if (this.ids.length === 0 || !this.editor.getBlock(press.blockId)) {
      this.finish();
      return;
    }
    this.dragging = true;
    // The closed hand everywhere until the drop (styles/base.css), as in Notion.
    document.documentElement.dataset.blockDragging = 'true';
    this.editor.getExtension(SideMenuExtension)?.hideMenuIfNotFrozen();
    this.preview = this.makePreview();
    this.indicator = document.createElement('div');
    this.indicator.className = this.classes.indicator;
    this.indicator.dataset.testid = 'drop-indicator';
    this.indicator.hidden = true;
    document.body.append(this.preview, this.indicator);
    this.update();
    this.frame = window.requestAnimationFrame(() => this.onFrame());
  }

  /** A faded copy of the dragged blocks, styled as the editor styles them. */
  private makePreview(): HTMLElement {
    const view = this.editor.prosemirrorView;
    const root =
      (view.dom.closest('.bn-root')?.cloneNode(false) as HTMLElement | undefined) ??
      document.createElement('div');
    root.removeAttribute('id');
    root.classList.add(this.classes.preview);
    root.dataset.testid = 'drag-preview';
    const inner = document.createElement('div');
    inner.className = view.dom.className;
    inner.removeAttribute('contenteditable');
    // The preview is outside the page, so it takes the page's zoom and pinch (PLAN.md P13.3,
    // P13.4) itself.
    const zoom = drawScale(view.dom);
    inner.style.zoom = String(zoom);
    inner.style.width = `${view.dom.getBoundingClientRect().width / zoom}px`;
    let first: DOMRect | null = null;
    for (const id of this.ids.slice(0, PREVIEW_BLOCKS)) {
      const escaped = CSS.escape(id);
      const element = view.dom.querySelector(
        `.bn-block-outer[data-id="${escaped}"], [data-node-type="columnList"][data-id="${escaped}"]`,
      );
      if (!element) continue;
      first ??= element.getBoundingClientRect();
      inner.appendChild(element.cloneNode(true));
    }
    root.appendChild(inner);
    const area = view.dom.getBoundingClientRect();
    this.grab = {
      x: area.left - this.pointer.x,
      y: (first?.top ?? this.pointer.y) - this.pointer.y,
    };
    return root;
  }

  private onFrame(): void {
    if (!this.dragging) return;
    this.autoscroll();
    const at = `${this.pointer.x},${this.pointer.y},${this.scroller?.scrollTop ?? 0}`;
    if (at !== this.drawnAt) this.update();
    this.frame = window.requestAnimationFrame(() => this.onFrame());
  }

  /** The preview under the pointer, and the place the blocks would land. */
  private update(): void {
    this.drawnAt = `${this.pointer.x},${this.pointer.y},${this.scroller?.scrollTop ?? 0}`;
    if (this.preview) {
      this.preview.style.transform = `translate(${this.pointer.x + this.grab.x}px, ${this.pointer.y + this.grab.y}px)`;
    }
    this.drop = dropAt(this.editor, this.ids, this.pointer.x, this.pointer.y);
    const indicator = this.indicator;
    if (!indicator) return;
    const drop = this.drop;
    indicator.hidden = drop === null;
    if (!drop) return;
    const { rect } = drop;
    if (drop.kind === 'line') {
      const y = drop.placement === 'before' ? rect.top : rect.bottom;
      indicator.dataset.orientation = 'horizontal';
      indicator.style.transform = `translate(${rect.left}px, ${y - 2}px)`;
      indicator.style.width = `${rect.width}px`;
      indicator.style.height = '4px';
    } else {
      const x = drop.side === 'left' ? rect.left - 6 : rect.right + 2;
      indicator.dataset.orientation = 'vertical';
      indicator.style.transform = `translate(${x}px, ${rect.top}px)`;
      indicator.style.width = '4px';
      indicator.style.height = `${rect.height}px`;
    }
  }

  private onRelease(event: MouseEvent): void {
    if (!this.dragging) {
      this.finish();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.pointer = { x: event.clientX, y: event.clientY };
    const drop = dropAt(this.editor, this.ids, this.pointer.x, this.pointer.y);
    const ids = this.ids;
    this.finish();
    if (!drop) return;
    applyDrop(this.editor, ids, drop);
    this.selection.selectIds(ids, { scroll: false });
  }

  /** Near the top or bottom edge of the view, the view scrolls (faster nearer the edge). */
  private autoscroll(): void {
    const scroller = this.scroller;
    if (!scroller) return;
    const area = scroller.getBoundingClientRect();
    const above = area.top + AUTOSCROLL_EDGE - this.pointer.y;
    const below = this.pointer.y - (area.bottom - AUTOSCROLL_EDGE);
    const speed = (depth: number) =>
      Math.ceil((Math.min(depth, AUTOSCROLL_EDGE) / AUTOSCROLL_EDGE) * AUTOSCROLL_MAX_STEP);
    if (above > 0) scroller.scrollTop -= speed(above);
    else if (below > 0) scroller.scrollTop += speed(below);
  }

  private finish(): void {
    window.cancelAnimationFrame(this.frame);
    this.drag?.abort();
    this.drag = null;
    this.preview?.remove();
    this.indicator?.remove();
    this.preview = null;
    this.indicator = null;
    this.press = null;
    this.drop = null;
    this.ids = [];
    this.dragging = false;
    delete document.documentElement.dataset.blockDragging;
  }
}
