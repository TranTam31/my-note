// The image viewer (ARCHITECTURE.md §7.4): an image block's picture in a panel over the window, opened
// from its hover button or a double-click. It opens fitted; the wheel or a touchpad pinch zooms at
// the pointer, a drag moves a picture larger than the window, a double-click switches between the
// fitted view and the picture's own size. A press on the dark area or Escape closes it.
import { assetUrl } from '@mynote/model';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import { Dialog } from '../../ui/dialog/Dialog';
import { Icon } from '../../ui/icon/Icon';
import type { IconName } from '../../ui/icon/icons';
import {
  canPan,
  clampView,
  fitScale,
  fittedView,
  panBy,
  toggleZoom,
  wheelFactor,
  zoomTo,
  ZOOM_STEP,
  type Point,
  type Size,
  type View,
} from './image-view';
import styles from './ImageViewer.module.css';

/** How far a press may move and still be a click (closing on the dark area), in pixels. */
const CLICK_SLOP = 4;
/** How far an arrow key moves a large picture. */
const KEY_PAN = 80;

export interface ImageViewerProps {
  assetId: string;
  name: string;
  caption: string;
  onClose(): void;
}

export function ImageViewer(props: ImageViewerProps) {
  // Portaled out of the editor; React would still pass its presses to the block's node view. Keys
  // are left alone: stopping them here would stop them reaching the window, and Escape with them.
  return createPortal(
    <div
      className={styles.events}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Dialog label="Image" large onClose={props.onClose} testId="image-viewer">
        <Viewer {...props} />
      </Dialog>
    </div>,
    document.body,
  );
}

function Viewer({ assetId, name, caption, onClose }: ImageViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size | null>(null);
  const [image, setImage] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  // While true the picture follows the window's size; any zoom or drag ends it.
  const fitted = useRef(true);
  // Buttons and keys glide; the wheel and drags follow the hand at once.
  const [glide, setGlide] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; start: Point; last: Point; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The first view once both sizes are known, and again on resizing.
  useLayoutEffect(() => {
    if (!stage || !image) return;
    setView((current) =>
      !current || fitted.current ? fittedView(image, stage) : clampView(current, image, stage),
    );
  }, [stage, image]);

  const ready = stage && image && view ? { stage, image, view } : null;
  // Read by listeners attached once.
  const latest = useRef(ready);
  useLayoutEffect(() => {
    latest.current = ready;
  });

  const apply = (next: View, smooth: boolean) => {
    fitted.current = false;
    setGlide(smooth);
    setView(next);
  };

  const pointIn = (clientX: number, clientY: number): Point => {
    const box = stageRef.current!.getBoundingClientRect();
    return { x: clientX - box.left, y: clientY - box.top };
  };

  // The wheel zooms at the pointer; a listener of its own, as React's wheel events are passive.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = latest.current;
      if (!current) return;
      const at = pointIn(event.clientX, event.clientY);
      const scale = current.view.scale * wheelFactor(event);
      apply(zoomTo(current.view, scale, at, current.image, current.stage), false);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  const center = (): Point => ({ x: (stage?.width ?? 0) / 2, y: (stage?.height ?? 0) / 2 });
  const zoomBy = (factor: number) => {
    if (!ready) return;
    apply(zoomTo(ready.view, ready.view.scale * factor, center(), ready.image, ready.stage), true);
  };
  const actualSize = () => {
    if (!ready) return;
    apply(zoomTo(ready.view, 1, center(), ready.image, ready.stage), true);
  };
  const fit = () => {
    if (!ready) return;
    fitted.current = true;
    setGlide(true);
    setView(fittedView(ready.image, ready.stage));
  };
  const copy = () =>
    void request('assets.copyImage', { id: assetId }).then((result) =>
      notify(
        result.ok ? { message: 'Image copied.' } : { message: result.error.message, tone: 'error' },
      ),
    );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const current = latest.current;
      if (!current) return;
      const pan = (x: number, y: number) =>
        apply(panBy(current.view, { x, y }, current.image, current.stage), true);
      const step: Record<string, () => void> = {
        '+': () => zoomBy(ZOOM_STEP),
        '=': () => zoomBy(ZOOM_STEP),
        '-': () => zoomBy(1 / ZOOM_STEP),
        '0': fit,
        '1': actualSize,
        ArrowLeft: () => pan(KEY_PAN, 0),
        ArrowRight: () => pan(-KEY_PAN, 0),
        ArrowUp: () => pan(0, KEY_PAN),
        ArrowDown: () => pan(0, -KEY_PAN),
      };
      const run = step[event.key];
      if (!run) return;
      event.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = { x: event.clientX, y: event.clientY };
    drag.current = { id: event.pointerId, start: at, last: at, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId || !ready) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!current.moved && Math.hypot(at.x - current.start.x, at.y - current.start.y) > CLICK_SLOP) {
      current.moved = true;
      setDragging(true);
    }
    if (current.moved && canPan(ready.view, ready.image, ready.stage)) {
      apply(
        panBy(
          ready.view,
          { x: at.x - current.last.x, y: at.y - current.last.y },
          ready.image,
          ready.stage,
        ),
        false,
      );
    }
    current.last = at;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    setDragging(false);
    if (!current || current.moved || !ready) return;
    // A click on the dark area closes; a click on the picture does nothing.
    const at = pointIn(event.clientX, event.clientY);
    const { view: v, image: i } = ready;
    const onPicture =
      at.x >= v.x &&
      at.x <= v.x + i.width * v.scale &&
      at.y >= v.y &&
      at.y <= v.y + i.height * v.scale;
    if (!onPicture) onClose();
  };

  const percent = ready ? Math.round(ready.view.scale * 100) : null;
  const pannable = ready ? canPan(ready.view, ready.image, ready.stage) : false;
  const atFit = ready
    ? Math.abs(ready.view.scale - fitScale(ready.image, ready.stage)) < 0.005
    : true;
  const title = caption || name;

  return (
    <div className={styles.viewer}>
      <div className={styles.bar}>
        <span className={styles.title} title={title}>
          {title}
        </span>
        <div className={styles.tools} role="toolbar" aria-label="Image">
          <Tool
            icon="minus"
            label="Zoom out (−)"
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            testId="image-viewer-zoom-out"
          />
          <button
            type="button"
            className={styles.percent}
            title={atFit ? 'Actual size (1)' : 'Fit to window (0)'}
            data-testid="image-viewer-percent"
            onClick={atFit ? actualSize : fit}
          >
            {percent === null ? '' : `${percent} %`}
          </button>
          <Tool
            icon="plus"
            label="Zoom in (+)"
            onClick={() => zoomBy(ZOOM_STEP)}
            testId="image-viewer-zoom-in"
          />
          <span className={styles.divider} />
          <Tool icon="copy" label="Copy image" onClick={copy} testId="image-viewer-copy" />
          <Tool icon="x" label="Close (Esc)" onClick={onClose} testId="image-viewer-close" />
        </div>
      </div>
      <div
        ref={stageRef}
        className={styles.stage}
        data-pannable={pannable || undefined}
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
      >
        {failed ? (
          <div className={styles.missing}>The image is missing from the workspace folder.</div>
        ) : (
          <img
            className={styles.picture}
            src={assetUrl(assetId)}
            alt={title}
            draggable={false}
            data-testid="image-viewer-picture"
            data-scale={ready ? ready.view.scale.toFixed(3) : undefined}
            data-glide={glide || undefined}
            style={
              ready
                ? {
                    width: ready.image.width,
                    height: ready.image.height,
                    transform: `translate(${ready.view.x}px, ${ready.view.y}px) scale(${ready.view.scale})`,
                  }
                : { visibility: 'hidden' }
            }
            onLoad={(event) => {
              const element = event.currentTarget;
              setImage({ width: element.naturalWidth, height: element.naturalHeight });
            }}
            onError={() => setFailed(true)}
            onDoubleClick={(event) => {
              if (!ready) return;
              const at = pointIn(event.clientX, event.clientY);
              const next = toggleZoom(ready.view, at, ready.image, ready.stage);
              fitted.current = next.scale === fitScale(ready.image, ready.stage);
              setGlide(true);
              setView(next);
            }}
          />
        )}
      </div>
    </div>
  );
}

function Tool({
  icon,
  label,
  onClick,
  testId,
}: {
  icon: IconName;
  label: string;
  onClick(): void;
  testId: string;
}) {
  return (
    <button
      type="button"
      className={styles.tool}
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}
