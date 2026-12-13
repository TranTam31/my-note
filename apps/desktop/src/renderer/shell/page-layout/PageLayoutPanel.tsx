// Page layout (PLAN.md P13.8), from the page's ⋯ menu in the main view or the side peek: the
// width in percent of the view (a slider), the alignment (left, centre, right), and Default, which
// brings back the reading column, centred. Changes show at once in every view of the page.
import { PAGE_WIDTH_MAX, PAGE_WIDTH_MIN, type PageLayout } from '@mynote/model';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { changeLayout, flushLayout, useLayoutPreview } from '../../services/page-layout';
import { useTarget } from '../../services/targets';
import { getPageZoom } from '../../services/zoom';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import styles from './PageLayoutPanel.module.css';

type Align = 'left' | 'center' | 'right';

const ALIGNS: { value: Align; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

export function PageLayoutPanel({
  pageId,
  at,
  layout,
  defaultWidth,
  onClose,
}: {
  pageId: string;
  at: Anchor;
  /** The page's layout when the panel opens. */
  layout: PageLayout;
  /** Where the slider rests for the default column: its share of the view, in percent. */
  defaultWidth: number;
  onClose(): void;
}) {
  const [width, setWidth] = useState<number | undefined>(layout.width);
  const [align, setAlign] = useState<Align>(layout.align ?? 'center');
  useEffect(() => () => flushLayout(pageId), [pageId]);

  const isDefault = width === undefined && align === 'center';
  const shown = width ?? Math.min(PAGE_WIDTH_MAX, Math.max(PAGE_WIDTH_MIN, defaultWidth));

  return createPortal(
    <Popover at={at} onClose={onClose} testId="page-layout" width={260}>
      <div className={styles.panel}>
        <div className={styles.heading}>Page layout</div>
        <div className={styles.row}>
          <label className={styles.label} htmlFor={`page-width-${pageId}`}>
            Width
          </label>
          <span className={styles.value} data-testid="page-layout-width-value">
            {width === undefined ? 'Default' : `${width} %`}
          </span>
        </div>
        <input
          id={`page-width-${pageId}`}
          className={styles.slider}
          type="range"
          min={PAGE_WIDTH_MIN}
          max={PAGE_WIDTH_MAX}
          step={1}
          value={shown}
          aria-valuetext={width === undefined ? 'Default' : `${width} %`}
          data-testid="page-layout-width"
          onChange={(event) => {
            const next = Number(event.target.value);
            setWidth(next);
            changeLayout(pageId, { width: next, ...(align !== 'center' ? { align } : {}) });
          }}
        />
        <div className={styles.row}>
          <span className={styles.label} id={`page-align-${pageId}`}>
            Align
          </span>
        </div>
        <div className={styles.segments} role="radiogroup" aria-labelledby={`page-align-${pageId}`}>
          {ALIGNS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="radio"
              aria-checked={align === item.value}
              className={styles.segment}
              data-testid={`page-layout-align-${item.value}`}
              onClick={() => {
                setAlign(item.value);
                changeLayout(
                  pageId,
                  {
                    ...(width !== undefined ? { width } : {}),
                    ...(item.value !== 'center' ? { align: item.value } : {}),
                  },
                  true,
                );
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.reset}
          data-testid="page-layout-default"
          disabled={isDefault}
          onClick={() => {
            setWidth(undefined);
            setAlign('center');
            changeLayout(pageId, {}, true);
          }}
        >
          Default
        </button>
      </div>
    </Popover>,
    document.body,
  );
}

/** The reading column's width with nothing chosen (`PageView.module.css`). */
const COLUMN = 760;
const COLUMN_WITH_DATABASE = 1080;

/** The shown view of the page in this role (kept tabs leave hidden ones mounted). */
function shownView(pageId: string, role: 'main' | 'peek'): HTMLElement | null {
  const views = document.querySelectorAll<HTMLElement>(
    `[data-testid="${role}-view"][data-page-id="${CSS.escape(pageId)}"]`,
  );
  return [...views].find((view) => view.clientWidth > 0) ?? null;
}

/** The default column's share of the view, in percent (the slider's resting place). */
function defaultShare(view: HTMLElement | null): number {
  if (!view || view.clientWidth === 0) return PAGE_WIDTH_MAX;
  const column = view.querySelector('[data-testid="database"]') ? COLUMN_WITH_DATABASE : COLUMN;
  return Math.round((column * getPageZoom() * 100) / view.clientWidth);
}

/**
 * The Page layout panel for a bar's page menu: `open` places it under the menu button; `panel`
 * is the element to render.
 */
export function usePageLayoutPanel(pageId: string, role: 'main' | 'peek') {
  const target = useTarget(pageId);
  const preview = useLayoutPreview(pageId);
  const [state, setState] = useState<{
    at: Anchor;
    layout: PageLayout;
    defaultWidth: number;
  } | null>(null);
  const open = (button: Element | null) => {
    const layout = preview ?? (target?.state === 'live' ? (target.layout ?? {}) : {});
    const at = button ? anchorBelow(button) : { x: window.innerWidth - 280, y: 48 };
    setState({ at, layout, defaultWidth: defaultShare(shownView(pageId, role)) });
  };
  const panel = state && (
    <PageLayoutPanel
      key={pageId}
      pageId={pageId}
      at={state.at}
      layout={state.layout}
      defaultWidth={state.defaultWidth}
      onClose={() => setState(null)}
    />
  );
  return { open, panel };
}
