// Editor halves of the image, file, bookmark and embed blocks (ARCHITECTURE.md §7.4, §10). They show
// stored data only: images and thumbnails come from the asset protocol, never from the web.
import {
  assetUrl,
  formatBytes,
  IMAGE_MIN_WIDTH,
  imageWidth,
  type LinkPreview,
} from '@mynote/model';
import { createReactBlockSpec } from '@blocknote/react';
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { isPageLocked } from '../../editor/page-lock';
import { request } from '../../services/bridge';
import { linkClickHandlers } from '../../services/links';
import { notify } from '../../services/notices';
import { useAssetInfo } from './assets';
import { ImageViewer } from './ImageViewer';
import { CopyLinkButton, LinkActionsMenu } from './LinkActions';
import styles from './media.module.css';
import { Icon } from '../../ui/icon/Icon';
import { drawScale } from '../../ui/zoom/css-zoom';

/** Keeps the editor's selection where it is when a button inside a block is pressed. */
const keepSelection = (event: ReactMouseEvent) => event.preventDefault();

async function run(op: () => ReturnType<typeof request>): Promise<void> {
  const result = await op();
  if (!result.ok) notify({ message: result.error.message, tone: 'error' });
}

function Thumbnail({
  assetId,
  className,
  alt,
}: {
  assetId: string;
  className: string | undefined;
  alt: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!assetId || failed) return null;
  return (
    <img
      className={className}
      src={assetUrl(assetId)}
      alt={alt}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Image

interface UpdatableBlock {
  id: string;
}
interface Updater {
  updateBlock(id: string, update: unknown): unknown;
}

/**
 * The caption line under an image, edited in place (PLAN.md P11.9). While editing it is an input
 * island: the editor leaves its keys, presses and clipboard alone (`editor/island-events.ts`).
 * Enter or a click elsewhere keeps the text, Escape gives back what was there.
 */
function CaptionLine({
  value,
  editing,
  onEdit,
  onDone,
}: {
  value: string;
  editing: boolean;
  onEdit(): void;
  onDone(text: string | null): void;
}) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // Focused when the line opens for editing (it is mounted afresh then), with its text selected.
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  if (!editing) {
    return (
      <figcaption
        className={styles.caption}
        data-testid="image-caption"
        onMouseDown={keepSelection}
        onClick={onEdit}
      >
        {value}
      </figcaption>
    );
  }
  return (
    <figcaption className={styles.caption} data-mynote-island="" data-testid="image-caption">
      <input
        className={styles.captionInput}
        data-testid="caption-input"
        aria-label="Caption"
        placeholder="Write a caption…"
        value={draft}
        ref={input}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => onDone(cancelled.current ? null : draft.trim())}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            cancelled.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </figcaption>
  );
}

/**
 * The bar on an image's right edge that resizes it (PLAN.md P11.9). The width follows the mouse
 * while dragging (drawn straight on the frame) and is stored once, on release: one undo step.
 */
function ResizeBar({
  onResize,
  locked,
}: {
  onResize(width: number): void;
  /** A locked page's images keep their size (§6.3). */
  locked(): boolean;
}) {
  return (
    <div
      className={styles.resizeBar}
      data-mynote-island=""
      data-no-box-select=""
      data-testid="image-resize"
      aria-hidden="true"
      onMouseDown={(event) => {
        // The bar sits in the image's frame, which sits in the column it may fill.
        const box = event.currentTarget.parentElement;
        const column = box?.parentElement;
        if (event.button !== 0 || !box || !column || locked()) return;
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        // Widths in the page's own pixels; the pointer moves in screen pixels (note pages may be
        // zoomed or pinched, PLAN.md P13.3, P13.4).
        const zoom = drawScale(box);
        const startWidth = box.getBoundingClientRect().width / zoom;
        const maxWidth = column.getBoundingClientRect().width / zoom;
        let width = startWidth;
        box.dataset.resizing = '';
        const move = (e: MouseEvent) => {
          e.preventDefault();
          width = Math.min(
            maxWidth,
            Math.max(IMAGE_MIN_WIDTH, startWidth + (e.clientX - startX) / zoom),
          );
          box.style.width = `${width}px`;
        };
        const up = () => {
          window.removeEventListener('mousemove', move, true);
          window.removeEventListener('mouseup', up, true);
          delete box.dataset.resizing;
          if (Math.round(width) === Math.round(startWidth)) box.style.width = '';
          else onResize(Math.round(width));
        };
        window.addEventListener('mousemove', move, true);
        window.addEventListener('mouseup', up, true);
      }}
    />
  );
}

function ImageView({
  block,
  editor,
}: {
  block: UpdatableBlock & {
    props: { assetId: string; name: string; caption: string; width: number };
  };
  editor: Updater;
}) {
  const { assetId, name, caption, width } = block.props;
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [viewing, setViewing] = useState(false);
  return (
    <figure
      className={styles.image}
      contentEditable={false}
      data-testid="image-block"
      data-asset-id={assetId}
    >
      {failed || !assetId ? (
        <div className={styles.missing} data-testid="asset-missing">
          The image {name ? `“${name}” ` : ''}is missing from the workspace folder.
        </div>
      ) : (
        <div
          className={styles.imageFrame}
          data-sized={width > 0 ? '' : undefined}
          style={width > 0 ? { width } : undefined}
        >
          <img
            src={assetUrl(assetId)}
            alt={caption || name}
            draggable={false}
            onError={() => setFailed(true)}
            onDoubleClick={() => setViewing(true)}
          />
          {!editing && (
            <div className={styles.imageTools}>
              {!caption && (
                <button
                  type="button"
                  className={styles.imageTool}
                  data-testid="image-add-caption"
                  title="Add a caption"
                  onMouseDown={keepSelection}
                  onClick={() => !isPageLocked(editor) && setEditing(true)}
                >
                  <Icon name="text" size={14} />
                  Caption
                </button>
              )}
              <button
                type="button"
                className={styles.imageTool}
                data-testid="image-view"
                title="View full size (double-click)"
                aria-label="View full size"
                onMouseDown={keepSelection}
                onClick={() => setViewing(true)}
              >
                <Icon name="expand" size={14} />
              </button>
              <CopyImageButton assetId={assetId} />
            </div>
          )}
          {viewing && (
            <ImageViewer
              assetId={assetId}
              name={name}
              caption={caption}
              onClose={() => setViewing(false)}
            />
          )}
          <ResizeBar
            locked={() => isPageLocked(editor)}
            onResize={(next) =>
              editor.updateBlock(block.id, { props: { width: imageWidth(next) ?? 0 } })
            }
          />
        </div>
      )}
      {(caption !== '' || editing) && (
        <CaptionLine
          // A fresh draft each time the line opens for editing.
          key={editing ? 'editing' : 'shown'}
          value={caption}
          editing={editing}
          // A locked page keeps its captions (§6.3).
          onEdit={() => !isPageLocked(editor) && setEditing(true)}
          onDone={(text) => {
            setEditing(false);
            if (text !== null && text !== caption) {
              editor.updateBlock(block.id, { props: { caption: text } });
            }
          }}
        />
      )}
    </figure>
  );
}

/** How long Copy image shows that it copied. */
const COPIED_MS = 1500;

/** Copy image: the stored picture on the clipboard, through the main process. */
function CopyImageButton({ assetId }: { assetId: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={styles.imageTool}
      data-testid="image-copy"
      data-copied={copied || undefined}
      title="Copy image"
      aria-label={copied ? 'Copied' : 'Copy image'}
      onMouseDown={keepSelection}
      onClick={() =>
        void request('assets.copyImage', { id: assetId }).then((result) => {
          if (result.ok) setCopied(true);
          else notify({ message: result.error.message, tone: 'error' });
        })
      }
    >
      <Icon name={copied ? 'tick' : 'copy'} size={14} />
    </button>
  );
}

export const imageBlockSpec = createReactBlockSpec(
  {
    type: 'image',
    propSchema: {
      assetId: { default: '' },
      name: { default: '' },
      caption: { default: '' },
      // Pixels; 0 for "as wide as the column" (the stored block leaves it out then).
      width: { default: 0 },
    },
    content: 'none',
  },
  { render: ({ block, editor }) => <ImageView block={block} editor={editor} /> },
);

// ---------------------------------------------------------------------------------------------
// File

function FileView({ assetId, name }: { assetId: string; name: string }) {
  const info = useAssetInfo(assetId);
  const missing = info === null;
  return (
    <div
      className={styles.file}
      contentEditable={false}
      data-testid="file-block"
      data-asset-id={assetId}
    >
      <span className={styles.fileIcon} aria-hidden="true">
        <Icon name="file" size={16} />
      </span>
      <span className={styles.fileName}>{name || 'File'}</span>
      <span className={styles.fileMeta}>
        {missing ? 'Missing' : info ? formatBytes(info.size) : ''}
      </span>
      {!missing && (
        <span className={styles.fileActions}>
          <button
            type="button"
            data-testid="file-save-copy"
            onMouseDown={keepSelection}
            onClick={() =>
              void run(() => request('assets.saveCopy', { id: assetId, ...(name ? { name } : {}) }))
            }
          >
            Save a copy…
          </button>
          <button
            type="button"
            data-testid="file-show-in-folder"
            onMouseDown={keepSelection}
            onClick={() => void run(() => request('assets.showInFolder', { id: assetId }))}
          >
            Show in folder
          </button>
        </span>
      )}
    </div>
  );
}

export const fileBlockSpec = createReactBlockSpec(
  {
    type: 'file',
    propSchema: { assetId: { default: '' }, name: { default: '' }, caption: { default: '' } },
    content: 'none',
  },
  { render: ({ block }) => <FileView assetId={block.props.assetId} name={block.props.name} /> },
);

// ---------------------------------------------------------------------------------------------
// Bookmark and embed

/** Editor props from a preview: strings, '' for unset. */
export function previewProps(
  preview: LinkPreview,
  keys: readonly (keyof LinkPreview)[],
): Record<string, string> {
  return Object.fromEntries(keys.map((key) => [key, preview[key] ?? '']));
}

const BOOKMARK_KEYS = ['url', 'title', 'description', 'provider', 'thumbnailAssetId'] as const;
const EMBED_KEYS = ['url', 'title', 'provider', 'author', 'thumbnailAssetId'] as const;

/** ↻: fetches the preview again (an explicit action, §10) and stores the new one. */
function RefreshButton({
  url,
  kind,
  onPreview,
}: {
  url: string;
  kind: 'bookmark' | 'embed';
  onPreview(preview: LinkPreview): void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={styles.refresh}
      title="Fetch the preview again"
      aria-label="Fetch the preview again"
      data-testid="preview-refresh"
      disabled={busy}
      onMouseDown={keepSelection}
      onClick={(event) => {
        event.stopPropagation();
        setBusy(true);
        void request('previews.fetch', { url, kind })
          .then((result) => {
            if (result.ok) onPreview(result.value);
            else notify({ message: `No preview: ${result.error.message}`, tone: 'error' });
          })
          .finally(() => setBusy(false));
      }}
    >
      {busy ? '…' : <Icon name="restore" size={14} />}
    </button>
  );
}

/** A bookmark's or embed's frame: Copy link and its own tools on hover, the link menu on right-click. */
function Card({
  children,
  testId,
  url,
  tools,
}: {
  children: ReactNode;
  testId: string;
  url: string;
  tools: ReactNode;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  return (
    <div
      className={styles.card}
      contentEditable={false}
      data-testid={testId}
      data-url={url}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      {children}
      <div className={styles.cardTools}>
        <CopyLinkButton url={url} className={styles.cardCopy} />
        {tools}
      </div>
      {menu && <LinkActionsMenu at={menu} url={url} onClose={() => setMenu(null)} />}
    </div>
  );
}

export const bookmarkBlockSpec = createReactBlockSpec(
  {
    type: 'bookmark',
    propSchema: {
      url: { default: '' },
      title: { default: '' },
      description: { default: '' },
      provider: { default: '' },
      thumbnailAssetId: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const { url, title, description, provider, thumbnailAssetId } = block.props;
      return (
        <Card
          testId="bookmark-block"
          url={url}
          tools={
            <RefreshButton
              url={url}
              kind="bookmark"
              onPreview={(preview) =>
                editor.updateBlock(block.id, { props: previewProps(preview, BOOKMARK_KEYS) })
              }
            />
          }
        >
          <div
            className={styles.cardText}
            role="link"
            tabIndex={-1}
            onMouseDown={keepSelection}
            {...linkClickHandlers(url)}
          >
            <div className={styles.cardTitle} data-testid="bookmark-title">
              {title || url}
            </div>
            {description && <div className={styles.cardDescription}>{description}</div>}
            <div className={styles.cardUrl}>{provider ? `${provider} · ${url}` : url}</div>
          </div>
          {thumbnailAssetId && (
            <div className={styles.cardImageBox}>
              <Thumbnail assetId={thumbnailAssetId} className={styles.cardImage} alt="" />
            </div>
          )}
        </Card>
      );
    },
  },
);

export const embedBlockSpec = createReactBlockSpec(
  {
    type: 'embed',
    propSchema: {
      url: { default: '' },
      title: { default: '' },
      provider: { default: '' },
      author: { default: '' },
      thumbnailAssetId: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block, editor }) => {
      const { url, title, provider, author, thumbnailAssetId } = block.props;
      return (
        <Card
          testId="embed-block"
          url={url}
          tools={
            <RefreshButton
              url={url}
              kind="embed"
              onPreview={(preview) =>
                editor.updateBlock(block.id, { props: previewProps(preview, EMBED_KEYS) })
              }
            />
          }
        >
          <div className={styles.embed}>
            <div className={styles.embedFrame}>
              <Thumbnail assetId={thumbnailAssetId} className={styles.embedImage} alt="" />
              <button
                type="button"
                className={styles.play}
                data-testid="embed-play"
                aria-label="Play the video in its own window"
                onMouseDown={keepSelection}
                onClick={() => void run(() => request('player.open', { url }))}
              >
                <Icon name="play" size={20} />
              </button>
            </div>
            <div
              className={styles.cardText}
              role="link"
              tabIndex={-1}
              onMouseDown={keepSelection}
              {...linkClickHandlers(url)}
            >
              <div className={styles.cardTitle} data-testid="embed-title">
                {title || url}
              </div>
              <div className={styles.cardUrl}>
                {[author, provider].filter(Boolean).join(' · ') || url}
              </div>
            </div>
          </div>
        </Card>
      );
    },
  },
);
