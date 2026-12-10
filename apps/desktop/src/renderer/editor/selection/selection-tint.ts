// How selected blocks look (PLAN.md P11.8): a tint over each one, inset from its top and bottom so
// selected neighbours stay apart (as Notion draws them), over blocks with a background of their
// own too (code, callouts). The tints are boxes in a layer of their own above the editor, not
// styles on BlockNote's DOM: a style rule keyed by block IDs made the browser restyle the whole
// page each time a box drag changed the selection, and attributes on that DOM are redrawn by
// ProseMirror at once.

import { drawScale } from '../../ui/zoom/css-zoom';

/** How far each tint stays inside its block's top and bottom, and reaches past its sides. */
const INSET_Y = 2;
const OUTSET_X = 4;

export class SelectionTint {
  private ids: readonly string[] = [];
  private frame = 0;
  private readonly observer: ResizeObserver;

  constructor(
    private readonly container: HTMLElement,
    private readonly layer: HTMLElement,
  ) {
    // Blocks move when anything above them changes size (an image loads, a toggle opens).
    this.observer = new ResizeObserver(() => this.redrawSoon());
    this.observer.observe(container);
  }

  dispose(): void {
    window.cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.layer.replaceChildren();
  }

  /** Draws these blocks as selected, now. */
  show(ids: readonly string[]): void {
    this.ids = ids;
    window.cancelAnimationFrame(this.frame);
    this.draw();
  }

  /** The document changed: the selected blocks may have moved. */
  redrawSoon(): void {
    if (this.ids.length === 0) return;
    window.cancelAnimationFrame(this.frame);
    this.frame = window.requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    const origin = this.container.getBoundingClientRect();
    // Every read before any write, so the browser lays the page out once.
    const boxes: DOMRect[] = [];
    for (const id of this.ids) {
      const escaped = CSS.escape(id);
      const block = this.container.querySelector(
        `.bn-block-outer[data-id="${escaped}"] > .bn-block, [data-node-type="columnList"][data-id="${escaped}"]`,
      );
      const box = block?.getBoundingClientRect();
      if (box && box.height > 0) boxes.push(box);
    }
    const tints = this.layer.children;
    while (tints.length > boxes.length) tints[tints.length - 1]!.remove();
    while (tints.length < boxes.length) {
      const tint = document.createElement('div');
      tint.dataset.testid = 'selection-tint';
      this.layer.appendChild(tint);
    }
    // Boxes are in screen pixels; the layer's own lengths are multiplied by the page's zoom and
    // pinch.
    const zoom = drawScale(this.layer);
    boxes.forEach((box, i) => {
      const style = (tints[i] as HTMLElement).style;
      style.transform = `translate(${(box.left - origin.left) / zoom - OUTSET_X}px, ${(box.top - origin.top) / zoom + INSET_Y}px)`;
      style.width = `${box.width / zoom + 2 * OUTSET_X}px`;
      style.height = `${Math.max(0, box.height / zoom - 2 * INSET_Y)}px`;
    });
  }
}
