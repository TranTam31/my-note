// Editor half of column layouts (PLAN.md P11.6–P11.7, ARCHITECTURE.md §7.4), built on BlockNote's
// layout blocks: a column list holds columns only and dissolves into its blocks when one column is
// left; a column lives only in a column list, holds any block but a column list, and goes away
// with its last block. Both are frames with a slot where BlockNote mounts their children. The
// handle in the gap before a column resizes it against the column to its left.
import { createReactBlockSpec, type ReactCustomBlockFrameProps } from '@blocknote/react';
import { COLUMN_WIDTH_RANGE } from '@mynote/model';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { canEdit } from '../../editor/page-lock';
import styles from './columns.module.css';

const columnListConfig = {
  type: 'columnList',
  propSchema: {},
  content: 'none',
  layoutOnly: true,
  children: { allow: ['column'], min: 2 },
} as const;

const columnConfig = {
  type: 'column',
  // Share of the row relative to the other columns (MyNote stores it only when it is not 1).
  propSchema: { width: { default: 1 as number } },
  content: 'none',
  layoutOnly: true,
  placeable: 'namedOnly',
  children: { exclude: ['columnList'] },
} as const;

/** The narrowest a column gets while resizing, in pixels. */
const MIN_COLUMN_PX = 48;

function ColumnListFrame({ slotRef }: ReactCustomBlockFrameProps<typeof columnListConfig>) {
  return <div ref={slotRef} className={styles.columnList} data-testid="column-list" />;
}

const share = (width: unknown) => (typeof width === 'number' && width > 0 ? width : 1);

function ColumnFrame({ block, editor, slotRef }: ReactCustomBlockFrameProps<typeof columnConfig>) {
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !canEdit(editor)) return;
    // Read now: the frame is not drawn again when a column is added before it.
    const list = editor.getParentBlock(block.id);
    const index = list?.children.findIndex((c) => c.id === block.id) ?? 0;
    const previous = index > 0 ? list?.children[index - 1] : undefined;
    if (!previous) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const mine = handle.parentElement!;
    const theirs = mine.ownerDocument.querySelector<HTMLElement>(
      `[data-node-type="column"][data-id="${CSS.escape(previous.id)}"]`,
    );
    if (!theirs) return;
    const startX = event.clientX;
    const theirPx = theirs.getBoundingClientRect().width;
    const pixels = theirPx + mine.getBoundingClientRect().width;
    const total = share(previous.props.width) + share(block.props.width);
    let next: [number, number] | null = null;
    handle.setPointerCapture(event.pointerId);
    handle.dataset.resizing = 'true';
    const move = (e: PointerEvent) => {
      const px = Math.min(
        pixels - MIN_COLUMN_PX,
        Math.max(MIN_COLUMN_PX, theirPx + e.clientX - startX),
      );
      const clamp = (w: number) =>
        Math.min(COLUMN_WIDTH_RANGE.max, Math.max(COLUMN_WIDTH_RANGE.min, w));
      next = [clamp((total * px) / pixels), clamp((total * (pixels - px)) / pixels)];
      // Drawn at once on this frame's own elements; the widths are saved on release.
      theirs.style.flexGrow = String(next[0]);
      mine.style.flexGrow = String(next[1]);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      delete handle.dataset.resizing;
      if (!next) return;
      const [left, right] = next;
      editor.transact(() => {
        editor.updateBlock(previous.id, { props: { width: left } });
        editor.updateBlock(block.id, { props: { width: right } });
      });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  return (
    <div
      className={styles.column}
      style={{ flexGrow: share(block.props.width) }}
      data-testid="column"
    >
      {/* Hidden before the first column by CSS, which follows the columns' order. */}
      <div
        className={styles.resize}
        contentEditable={false}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize columns"
        data-testid="column-resize"
        data-no-box-select
        onPointerDown={startResize}
      />
      <div ref={slotRef} className={styles.slot} />
    </div>
  );
}

export const columnListBlockSpec = createReactBlockSpec(columnListConfig, {
  renderFrame: ColumnListFrame,
});

export const columnBlockSpec = createReactBlockSpec(columnConfig, {
  renderFrame: ColumnFrame,
});
