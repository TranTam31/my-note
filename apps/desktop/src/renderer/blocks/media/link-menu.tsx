// The menu offered after pasting a lone link (ARCHITECTURE.md §10): Dismiss, Mention, Bookmark and,
// for YouTube, Embed. Nothing is fetched until one is chosen; typing closes the menu and the link
// stays a link. A failed preview keeps the link and says why.
import { youTubeVideoId, type EditorBlock, type LinkPreview } from '@mynote/model';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import type { MyNoteEditor } from '../../editor/schema';
import { Popover, type Anchor } from '../../ui/popover/Popover';
import { previewProps } from './MediaBlocks';
import styles from './media.module.css';

export type LinkChoice = 'mention' | 'bookmark' | 'embed';

export interface PastedLink {
  blockId: string;
  url: string;
  at: Anchor;
}

interface EditorInline {
  type: string;
  href?: string;
  content?: unknown;
  props?: Record<string, unknown>;
  text?: string;
}

function linkText(item: EditorInline): string {
  if (typeof item.content === 'string') return item.content;
  if (Array.isArray(item.content)) {
    return (item.content as EditorInline[]).map((c) => c.text ?? '').join('');
  }
  return '';
}

/** The pasted link inside a block's content: the last link to that address. */
function findLink(content: EditorInline[], url: string): number {
  for (let i = content.length - 1; i >= 0; i--) {
    const item = content[i]!;
    if (item.type === 'link' && (item.href === url || linkText(item) === url)) return i;
  }
  return -1;
}

function isBlank(content: EditorInline[]): boolean {
  return content.every((item) => item.type === 'text' && (item.text ?? '').trim() === '');
}

/**
 * Puts a fetched preview where the pasted link is: a web mention in its place, or a bookmark or
 * embed block (replacing the line when the link was all it held). Returns false when the link is
 * gone (edited away meanwhile).
 */
export function applyPreview(
  editor: MyNoteEditor,
  pasted: { blockId: string; url: string },
  choice: LinkChoice,
  preview: LinkPreview,
): boolean {
  const block = editor.getBlock(pasted.blockId) as unknown as EditorBlock | undefined;
  if (!block || !Array.isArray(block.content)) return false;
  const content = [...(block.content as EditorInline[])];
  const index = findLink(content, pasted.url);
  if (index === -1) return false;

  if (choice === 'mention') {
    content.splice(index, 1, {
      type: 'webMention',
      props: previewProps(preview, ['url', 'title', 'author', 'provider', 'thumbnailAssetId']),
    });
    editor.updateBlock(block.id, { content } as never);
    return true;
  }
  const created =
    choice === 'bookmark'
      ? {
          type: 'bookmark',
          props: previewProps(preview, [
            'url',
            'title',
            'description',
            'provider',
            'thumbnailAssetId',
          ]),
        }
      : {
          type: 'embed',
          props: previewProps(preview, ['url', 'title', 'provider', 'author', 'thumbnailAssetId']),
        };
  content.splice(index, 1);
  editor.transact(() => {
    if (isBlank(content) && block.children.length === 0) {
      editor.replaceBlocks([block.id], [created as never]);
    } else {
      editor.updateBlock(block.id, { content } as never);
      editor.insertBlocks([created as never], block.id, 'after');
    }
  });
  return true;
}

/** Fetches the preview for a choice and applies it; failures keep the link and show a notice. */
export async function choosePreview(
  editor: MyNoteEditor,
  pasted: { blockId: string; url: string },
  choice: LinkChoice,
): Promise<void> {
  const result = await request('previews.fetch', { url: pasted.url, kind: choice });
  if (!result.ok) {
    notify({
      message: `No preview: ${result.error.message} The link was kept.`,
      tone: 'error',
    });
    return;
  }
  applyPreview(editor, pasted, choice, result.value);
}

export function LinkMenu({
  link,
  editor,
  onClose,
}: {
  link: PastedLink;
  editor: MyNoteEditor;
  onClose(): void;
}) {
  const [loading, setLoading] = useState<LinkChoice | null>(null);
  const loadingRef = useRef(loading);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  const youTube = youTubeVideoId(link.url) !== null;

  // Typing (or any key but the menu's own) closes it; the link stays a link.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (loadingRef.current) return;
      if ((event.target as Element | null)?.closest?.('[data-testid="link-menu"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const choose = (choice: LinkChoice) => {
    setLoading(choice);
    void choosePreview(editor, link, choice).finally(onClose);
  };
  const items: { choice: LinkChoice | 'dismiss'; label: string; hint: string }[] = [
    { choice: 'dismiss', label: 'Dismiss', hint: 'Keep it as a link' },
    { choice: 'mention', label: 'Mention', hint: 'Title inline' },
    { choice: 'bookmark', label: 'Bookmark', hint: 'Card with title and image' },
    ...(youTube
      ? [{ choice: 'embed' as const, label: 'Embed', hint: 'Video, played on request' }]
      : []),
  ];
  return createPortal(
    <Popover
      at={link.at}
      onClose={() => (loadingRef.current ? undefined : onClose())}
      testId="link-menu"
      width={240}
    >
      <div className={styles.linkMenu} role="menu" aria-label="Paste link as">
        {loading ? (
          <div className={styles.linkMenuLoading} data-testid="link-menu-loading">
            Loading preview…
          </div>
        ) : (
          items.map((item) => (
            <button
              key={item.choice}
              type="button"
              role="menuitem"
              className={styles.linkMenuItem}
              data-testid={`link-menu-${item.choice}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (item.choice === 'dismiss' ? onClose() : choose(item.choice))}
            >
              <span>{item.label}</span>
              <span className={styles.linkMenuHint}>{item.hint}</span>
            </button>
          ))
        )}
      </div>
    </Popover>,
    document.body,
  );
}
