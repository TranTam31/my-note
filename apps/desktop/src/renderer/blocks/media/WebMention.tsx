// Inline web mention (ARCHITECTURE.md §6.3, §7.4; PLAN.md P11.11): a stored link preview shown as
// Notion shows a link mention, with the site's icon, the author or site in grey and the title.
// Resting the mouse on it opens a card drawn from what is stored (the embed's look for a video,
// the bookmark's for a page); nothing is fetched to show it. Clicking opens the link in the
// default browser; the card copies the link. Right-click opens the link menu (PLAN.md P12.1):
// open as a browser profile, copy, fetch the preview again, show as a URL, bookmark or embed,
// or remove the link and keep its title as text.
import { assetUrl, youTubeVideoId, type LinkPreview, type WebMentionInline } from '@mynote/model';
import type { BlockNoteEditor } from '@blocknote/core';
import { createReactInlineContentSpec } from '@blocknote/react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { openLinkByClick } from '../../services/links';
import { notify } from '../../services/notices';
import { Icon } from '../../ui/icon/Icon';
import type { MenuItem } from '../../ui/menu/Menu';
import { CopyLinkButton, LinkActionsMenu } from './LinkActions';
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

/** Refresh preview (link menu): fetches the mention's preview again. */
function refreshPreview(url: string, onPreview: (preview: LinkPreview) => void) {
  void request('previews.fetch', { url, kind: 'mention' }).then((result) => {
    if (result.ok) onPreview(result.value);
    else notify({ message: `No preview: ${result.error.message}`, tone: 'error' });
  });
}

/** Where a mention sits in the editor, for the menu's Show as and Remove link. */
interface MentionPlace {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  editor: BlockNoteEditor<any, any, any>;
  getPos(): number | undefined;
  nodeSize: number;
}

/** Replaces the mention with plain text, linked or not; one undo step. */
function replaceWithText(place: MentionPlace, text: string, href?: string) {
  const pos = place.getPos();
  if (pos === undefined) return;
  const schema = place.editor.pmSchema;
  const link = schema.marks.link;
  const marks = href && link ? [link.create({ href })] : [];
  place.editor.transact((tr) =>
    tr.replaceWith(pos, pos + place.nodeSize, schema.text(text, marks)),
  ); // The menu had the focus: give it back to the page, so typing and Ctrl+Z go on there.
  place.editor.focus();
}

/**
 * Show as Bookmark or Embed: the mention leaves its line and the block goes below it, or in its
 * place when the line holds nothing else; one undo step.
 */
function replaceWithBlock(place: MentionPlace, props: MentionProps, type: 'bookmark' | 'embed') {
  const pos = place.getPos();
  if (pos === undefined) return;
  const editor = place.editor;
  const block =
    type === 'bookmark'
      ? {
          type,
          props: {
            url: props.url,
            title: props.title,
            description: props.description,
            provider: props.provider,
            thumbnailAssetId: props.thumbnailAssetId,
          },
        }
      : {
          type,
          props: {
            url: props.url,
            title: props.title,
            provider: props.provider,
            author: props.author,
            thumbnailAssetId: props.thumbnailAssetId,
          },
        };
  editor.transact(() => {
    let id: string | null = null;
    editor.transact((tr) => {
      const at = tr.doc.resolve(pos);
      for (let depth = at.depth; depth > 0 && id === null; depth--) {
        const node = at.node(depth);
        if (node.type.name === 'blockContainer') id = String(node.attrs.id);
      }
      tr.delete(pos, pos + place.nodeSize);
    });
    if (id === null) return;
    const line = editor.getBlock(id);
    if (!line) return;
    const content: unknown = line.content;
    const empty =
      Array.isArray(content) &&
      content.every(
        (item: { type: string; text?: string }) =>
          item.type === 'text' && (item.text ?? '').trim() === '',
      );
    if (empty && line.children.length === 0) editor.replaceBlocks([id], [block]);
    else editor.insertBlocks([block], id, 'after');
  });
  editor.focus();
}

/** Whether the mention sits in a table cell, where only text belongs. */
function inTableCell(place: MentionPlace): boolean {
  const pos = place.getPos();
  if (pos === undefined) return false;
  try {
    const at = place.editor.prosemirrorState.doc.resolve(pos);
    for (let depth = at.depth; depth > 0; depth--) {
      const name = at.node(depth).type.name;
      if (name === 'tableCell' || name === 'tableHeader') return true;
    }
  } catch {
    // A position from before the document changed: not known to be in a table.
  }
  return false;
}

/** What the link menu adds for a mention; in a table cell, Show as offers only URL. */
function mentionMenuItems(
  props: MentionProps,
  place: MentionPlace,
  onPreview: (preview: LinkPreview) => void,
): MenuItem[] {
  const url: MenuItem = {
    label: 'URL',
    icon: 'link',
    run: () => replaceWithText(place, props.url, props.url),
    testId: 'link-actions-as-url',
  };
  const showAs: MenuItem[] = inTableCell(place)
    ? [url]
    : [
        url,
        {
          label: 'Bookmark',
          icon: 'file',
          run: () => replaceWithBlock(place, props, 'bookmark'),
          testId: 'link-actions-as-bookmark',
        },
      ];
  if (youTubeVideoId(props.url) && showAs.length > 1) {
    showAs.push({
      label: 'Embed video',
      icon: 'play',
      run: () => replaceWithBlock(place, props, 'embed'),
      testId: 'link-actions-as-embed',
    });
  }
  return [
    {
      label: 'Refresh preview',
      icon: 'restore',
      run: () => refreshPreview(props.url, onPreview),
      testId: 'link-actions-refresh',
    },
    {
      label: 'Show as',
      icon: 'swap',
      run: () => {},
      submenu: showAs,
      testId: 'link-actions-show-as',
    },
    {
      label: 'Remove link',
      icon: 'trash',
      danger: true,
      run: () => replaceWithText(place, props.title || props.url),
      testId: 'link-actions-remove',
    },
  ];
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
}: {
  props: MentionProps;
  anchor: HTMLElement;
  onEnter(): void;
  onLeave(): void;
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
      onClick={(event) => {
        // The card is portaled: its click would also reach the mention through React.
        event.stopPropagation();
        openLinkByClick(props.url, event);
      }}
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
      <CopyLinkButton url={props.url} className={styles.mentionCardCopy} />
    </div>
  );
}

function WebMentionLabel({
  props,
  place,
  onPreview,
}: {
  props: MentionProps;
  /** Where it sits in an editor; without one (a read-only view) the menu has only link actions. */
  place?: MentionPlace;
  onPreview?(preview: LinkPreview): void;
}) {
  // The mention the card is open under; null while closed.
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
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
          // Not while a button is down or the menu is open: a box selection or a block drag is
          // passing over, or the menu covers the card's place.
          if (event.buttons !== 0 || menu) return;
          schedule(event.currentTarget, CARD_OPEN_DELAY_MS);
        }}
        onMouseLeave={() => schedule(null, CARD_CLOSE_DELAY_MS)}
        onClick={(event) => {
          event.preventDefault();
          cancel();
          setOpen(null);
          openLinkByClick(props.url, event);
        }}
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          cancel();
          setOpen(null);
          openLinkByClick(props.url, event);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          setOpen(null);
          setMenu({ x: event.clientX, y: event.clientY });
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
          />,
          document.body,
        )}
      {menu && (
        <LinkActionsMenu
          at={menu}
          url={props.url}
          extra={place && onPreview ? mentionMenuItems(props, place, onPreview) : undefined}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/**
 * A stored web mention drawn outside an editor (the Journal's read-only views, §14.3): the same
 * label, card and link menu, without the actions that change the page.
 */
export function StaticWebMention({ mention }: { mention: WebMentionInline }) {
  const props = Object.fromEntries(
    WEB_MENTION_KEYS.map((key) => [key, mention[key] ?? '']),
  ) as MentionProps;
  return <WebMentionLabel props={props} />;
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
    render: ({ inlineContent, updateInlineContent, editor, getPos, node }) => (
      <WebMentionLabel
        props={inlineContent.props}
        place={{ editor, getPos, nodeSize: node.nodeSize }}
        onPreview={(preview) =>
          updateInlineContent({ type: 'webMention', props: webMentionProps(preview) })
        }
      />
    ),
  },
);
