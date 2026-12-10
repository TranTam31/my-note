// Inline web mention (ARCHITECTURE.md §6.3, §7.4; PLAN.md P11.11): a stored link preview shown as
// Notion shows a link mention, with the site's icon, the author or site in grey and the title.
// Resting the mouse on it opens a card drawn from what is stored (the embed's look for a video,
// the bookmark's for a page); nothing is fetched to show it. Clicking opens the link in the
// default browser; ↻ in the card fetches the preview again, on request only.
import { assetUrl, youTubeVideoId, type LinkPreview } from '@mynote/model';
import { createReactInlineContentSpec } from '@blocknote/react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import { Icon } from '../../ui/icon/Icon';
import styles from './media.module.css';

/** How long the mouse rests on a mention before its card opens, and lingers before it closes. */
export const CARD_OPEN_DELAY_MS = 500;
const CARD_CLOSE_DELAY_MS = 150;

/** The props a web mention keeps in the editor: strings, '' for unset. */
export const WEB_MENTION_KEYS = [
  'url',
  'title',
  'author',
  'provider',
  'description',
  'thumbnailAssetId',
  'iconAssetId',
] as const satisfies readonly (keyof LinkPreview)[];

type MentionProps = Record<(typeof WEB_MENTION_KEYS)[number], string>;

/** Editor props for a web mention from a fetched preview. */
export function webMentionProps(preview: LinkPreview): MentionProps {
  return Object.fromEntries(
    WEB_MENTION_KEYS.map((key) => [key, preview[key] ?? '']),
  ) as MentionProps;
}

function openLink(url: string) {
  void request('links.open', { url }).then((result) => {
    if (!result.ok) notify({ message: result.error.message, tone: 'error' });
  });
}

/** A stored image that hides itself when its asset is missing. */
function StoredImage({ assetId, className }: { assetId: string; className: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!assetId || failed) return null;
  return (
    <img
      className={className}
      src={assetUrl(assetId)}
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/** YouTube's mark, drawn here so video mentions need no fetched icon. */
function VideoMark() {
  return (
    <svg viewBox="0 0 24 24" className={styles.webMentionIcon} aria-hidden="true">
      <rect x="1" y="4.5" width="22" height="15" rx="4.5" fill="#ff0033" />
      <path d="M10 8.6v6.8l5.8-3.4z" fill="#fff" />
    </svg>
  );
}

/** The site's icon: the stored one, YouTube's mark for a video, else a plain link icon. */
function SiteIcon({ url, iconAssetId }: { url: string; iconAssetId: string }) {
  const [failed, setFailed] = useState(false);
  if (iconAssetId && !failed) {
    return (
      <img
        className={styles.webMentionIcon}
        src={assetUrl(iconAssetId)}
        alt=""
        draggable={false}
        data-testid="web-mention-icon"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className={styles.webMentionIconBox} data-testid="web-mention-icon" aria-hidden="true">
      {youTubeVideoId(url) ? <VideoMark /> : <Icon name="link" size={14} />}
    </span>
  );
}

/** Grey text before the title: the channel or author, else the site's name. */
function sourceOf(props: MentionProps): string {
  const source = props.author || props.provider;
  return source && source !== props.title ? source : '';
}

function RefreshButton({ url, onPreview }: { url: string; onPreview(p: LinkPreview): void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={styles.mentionCardRefresh}
      title="Fetch the preview again"
      aria-label="Fetch the preview again"
      data-testid="preview-refresh"
      disabled={busy}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        setBusy(true);
        void request('previews.fetch', { url, kind: 'mention' })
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

/** Where the card goes: under the mention, or above it when there is no room below. */
function cardPlace(anchor: DOMRect, card: { width: number; height: number }): CSSProperties {
  const gap = 6;
  const margin = 8;
  const below = anchor.bottom + gap;
  const top =
    below + card.height + margin > window.innerHeight && anchor.top - gap - card.height > margin
      ? anchor.top - gap - card.height
      : below;
  const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - card.width - margin));
  return { top, left };
}

function MentionCard({
  props,
  anchor,
  onEnter,
  onLeave,
  onPreview,
}: {
  props: MentionProps;
  anchor: HTMLElement;
  onEnter(): void;
  onLeave(): void;
  onPreview(preview: LinkPreview): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden', top: 0, left: 0 });
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    setPlace(cardPlace(anchor.getBoundingClientRect(), card.getBoundingClientRect()));
  }, [anchor, props]);

  const video = youTubeVideoId(props.url) !== null;
  return (
    <div
      ref={ref}
      className={`${styles.mentionCard} ${video ? styles.mentionCardVideo : ''}`}
      style={place}
      role="link"
      tabIndex={-1}
      data-testid="web-mention-card"
      data-url={props.url}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => openLink(props.url)}
    >
      {video ? (
        <>
          <div className={styles.embedFrame}>
            <StoredImage assetId={props.thumbnailAssetId} className={styles.embedImage} />
            <span className={styles.mentionCardPlay} aria-hidden="true">
              <Icon name="play" size={18} />
            </span>
          </div>
          <div className={styles.cardText}>
            <div className={styles.cardTitle}>{props.title || props.url}</div>
            <div className={styles.cardUrl}>
              {[props.author, props.provider].filter(Boolean).join(' · ') || props.url}
            </div>
          </div>
        </>
      ) : (
        <div className={styles.mentionCardPage}>
          <div className={styles.cardText}>
            <div className={styles.cardTitle}>{props.title || props.url}</div>
            {props.description && <div className={styles.cardDescription}>{props.description}</div>}
            <div className={styles.mentionCardUrl}>
              <SiteIcon url={props.url} iconAssetId={props.iconAssetId} />
              <span>{props.url}</span>
            </div>
          </div>
          {props.thumbnailAssetId && (
            <div className={styles.cardImageBox}>
              <StoredImage assetId={props.thumbnailAssetId} className={styles.cardImage} />
            </div>
          )}
        </div>
      )}
      <RefreshButton url={props.url} onPreview={onPreview} />
    </div>
  );
}

function WebMentionLabel({
  props,
  onPreview,
}: {
  props: MentionProps;
  onPreview(preview: LinkPreview): void;
}) {
  // The mention the card is open under; null while closed.
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const timer = useRef(0);
  const schedule = (next: HTMLElement | null, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), delay);
  };
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // A scroll, a key or a press elsewhere closes the card.
  useEffect(() => {
    if (!open) return;
    const close = () => {
      cancel();
      setOpen(null);
    };
    const onPress = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.('[data-testid="web-mention-card"]')) return;
      close();
    };
    window.addEventListener('scroll', close, { capture: true });
    window.addEventListener('keydown', close, { capture: true });
    window.addEventListener('mousedown', onPress, { capture: true });
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('scroll', close, { capture: true });
      window.removeEventListener('keydown', close, { capture: true });
      window.removeEventListener('mousedown', onPress, { capture: true });
      window.removeEventListener('blur', close);
    };
  }, [open]);

  const source = sourceOf(props);
  return (
    <>
      <span
        className={styles.webMention}
        data-testid="web-mention"
        data-url={props.url}
        onMouseEnter={(event) => {
          // Not while a button is down: a box selection or a block drag is passing over.
          if (event.buttons !== 0) return;
          schedule(event.currentTarget, CARD_OPEN_DELAY_MS);
        }}
        onMouseLeave={() => schedule(null, CARD_CLOSE_DELAY_MS)}
        onClick={(event) => {
          event.preventDefault();
          cancel();
          setOpen(null);
          openLink(props.url);
        }}
      >
        <SiteIcon url={props.url} iconAssetId={props.iconAssetId} />
        {source && (
          <span className={styles.webMentionSource} data-testid="web-mention-source">
            {source}
          </span>
        )}
        <span className={styles.webMentionTitle} data-testid="web-mention-title">
          {props.title || props.url}
        </span>
      </span>
      {open &&
        createPortal(
          <MentionCard
            props={props}
            anchor={open}
            onEnter={cancel}
            onLeave={() => schedule(null, CARD_CLOSE_DELAY_MS)}
            onPreview={onPreview}
          />,
          document.body,
        )}
    </>
  );
}

export const webMentionSpec = createReactInlineContentSpec(
  {
    type: 'webMention',
    propSchema: {
      url: { default: '' },
      title: { default: '' },
      author: { default: '' },
      provider: { default: '' },
      description: { default: '' },
      thumbnailAssetId: { default: '' },
      iconAssetId: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ inlineContent, updateInlineContent }) => (
      <WebMentionLabel
        props={inlineContent.props}
        onPreview={(preview) =>
          updateInlineContent({ type: 'webMention', props: webMentionProps(preview) })
        }
      />
    ),
  },
);
