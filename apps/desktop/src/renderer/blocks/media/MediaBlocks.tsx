// Editor halves of the image, file, bookmark and embed blocks (ARCHITECTURE.md §7.4, §10). They show
// stored data only: images and thumbnails come from the asset protocol, never from the web.
import { assetUrl, formatBytes, type LinkPreview } from '@mynote/model';
import { createReactBlockSpec } from '@blocknote/react';
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import { TextInput } from '../database/ValueEditor';
import { useAssetInfo } from './assets';
import styles from './media.module.css';
import { Icon } from '../../ui/icon/Icon';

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

function CaptionEditor({
  value,
  at,
  onCommit,
  onClose,
}: {
  value: string;
  at: Anchor;
  onCommit(text: string): void;
  onClose(): void;
}) {
  return createPortal(
    <Popover at={at} onClose={onClose} testId="caption-editor" width={360}>
      <TextInput
        value={value}
        autoFocus
        placeholder="Write a caption"
        testId="caption-input"
        onCommit={(text) => {
          onCommit(text.trim());
          onClose();
        }}
      />
    </Popover>,
    document.body,
  );
}

function ImageView({
  block,
  editor,
}: {
  block: UpdatableBlock & { props: { assetId: string; name: string; caption: string } };
  editor: Updater;
}) {
  const { assetId, name, caption } = block.props;
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Anchor | null>(null);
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
        <img
          src={assetUrl(assetId)}
          alt={caption || name}
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
      <figcaption
        className={caption ? styles.caption : styles.captionEmpty}
        data-testid="image-caption"
        onMouseDown={keepSelection}
        onClick={(event) => setEditing(anchorBelow(event.currentTarget))}
      >
        {caption || 'Add a caption'}
      </figcaption>
      {editing && (
        <CaptionEditor
          value={caption}
          at={editing}
          onClose={() => setEditing(null)}
          onCommit={(text) => {
            if (text !== caption) editor.updateBlock(block.id, { props: { caption: text } });
          }}
        />
      )}
    </figure>
  );
}

export const imageBlockSpec = createReactBlockSpec(
  {
    type: 'image',
    propSchema: { assetId: { default: '' }, name: { default: '' }, caption: { default: '' } },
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

function openLink(url: string) {
  void run(() => request('links.open', { url }));
}

function Card({ children, testId, url }: { children: ReactNode; testId: string; url: string }) {
  return (
    <div className={styles.card} contentEditable={false} data-testid={testId} data-url={url}>
      {children}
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
        <Card testId="bookmark-block" url={url}>
          <div
            className={styles.cardText}
            role="link"
            tabIndex={-1}
            onMouseDown={keepSelection}
            onClick={() => openLink(url)}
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
          <RefreshButton
            url={url}
            kind="bookmark"
            onPreview={(preview) =>
              editor.updateBlock(block.id, { props: previewProps(preview, BOOKMARK_KEYS) })
            }
          />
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
        <Card testId="embed-block" url={url}>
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
              onClick={() => openLink(url)}
            >
              <div className={styles.cardTitle} data-testid="embed-title">
                {title || url}
              </div>
              <div className={styles.cardUrl}>
                {[author, provider].filter(Boolean).join(' · ') || url}
              </div>
            </div>
          </div>
          <RefreshButton
            url={url}
            kind="embed"
            onPreview={(preview) =>
              editor.updateBlock(block.id, { props: previewProps(preview, EMBED_KEYS) })
            }
          />
        </Card>
      );
    },
  },
);
