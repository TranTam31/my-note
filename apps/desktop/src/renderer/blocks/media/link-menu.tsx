// The menu offered after pasting a lone link (ARCHITECTURE.md §10; PLAN.md P11.11), in Notion's
// order: Mention (highlighted, so Enter applies it), Embed video for YouTube, Bookmark, URL. In a
// table cell only Mention and URL: a cell holds a line of text, not blocks, and a mention's
// fetched title is short enough for one. Nothing is fetched until one is chosen; Escape, URL or typing keeps the link as it is. A failed
// preview keeps the link and says why.
import { youTubeVideoId, type EditorBlock, type LinkPreview } from '@mynote/model';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import type { MyNoteEditor } from '../../editor/schema';
import { Popover, type Anchor } from '../../ui/popover/Popover';
import { previewProps } from './MediaBlocks';
import { webMentionProps } from './WebMention';
import styles from './media.module.css';

export type LinkChoice = 'mention' | 'bookmark' | 'embed';
type MenuChoice = LinkChoice | 'url';

/** The menu's items, in Notion's order; Embed video only for a YouTube link. */
export function linkMenuItems(
  url: string,
  inTable = false,
): { choice: MenuChoice; label: string }[] {
  if (inTable) {
    return [
      { choice: 'mention', label: 'Mention' },
      { choice: 'url', label: 'URL' },
    ];
  }
  return [
    { choice: 'mention', label: 'Mention' },
    ...(youTubeVideoId(url) !== null ? [{ choice: 'embed' as const, label: 'Embed video' }] : []),
    { choice: 'bookmark', label: 'Bookmark' },
    { choice: 'url', label: 'URL' },
  ];
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock']);

/** A table cell, by row and by the cell's place in its row. */
export interface CellAt {
  row: number;
  column: number;
}

/** Where a link was pasted: a block's text, or a cell of a table block. */
export interface PastedAt {
  blockId: string;
  url: string;
  cell?: CellAt | null;
}

export interface PastedLink extends PastedAt {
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

interface EditorTable {
  type: 'tableContent';
  rows: { cells: (EditorInline[] | { content: EditorInline[] })[] }[];
}

const cellContent = (cell: EditorInline[] | { content: EditorInline[] }): EditorInline[] =>
  Array.isArray(cell) ? cell : Array.isArray(cell.content) ? cell.content : [];

/**
 * The cell holding the pasted link: the one it was pasted in, or, when rows or columns moved
 * meanwhile, the last cell that holds a link to that address.
 */
function findCell(table: EditorTable, url: string, at: CellAt): CellAt | null {
  const pasted = table.rows[at.row]?.cells[at.column];
  if (pasted && findLink(cellContent(pasted), url) !== -1) return at;
  for (let row = table.rows.length - 1; row >= 0; row--) {
    const cells = table.rows[row]!.cells;
    for (let column = cells.length - 1; column >= 0; column--) {
      if (findLink(cellContent(cells[column]!), url) !== -1) return { row, column };
    }
  }
  return null;
}

/** A mention in place of the pasted link in a table cell; false when the link is gone. */
function mentionInCell(
  editor: MyNoteEditor,
  block: EditorBlock,
  pasted: PastedAt & { cell: CellAt },
  preview: LinkPreview,
): boolean {
  const table = block.content as unknown as EditorTable | null;
  if (!table || table.type !== 'tableContent') return false;
  const at = findCell(table, pasted.url, pasted.cell);
  if (!at) return false;
  const rows = table.rows.map((row, r) =>
    r !== at.row
      ? row
      : {
          ...row,
          cells: row.cells.map((cell, c) => {
            if (c !== at.column) return cell;
            const content = [...cellContent(cell)];
            content.splice(findLink(content, pasted.url), 1, {
              type: 'webMention',
              props: webMentionProps(preview),
            });
            return Array.isArray(cell) ? content : { ...cell, content };
          }),
        },
  );
  editor.updateBlock(block.id, { content: { ...table, rows } } as never);
  return true;
}

/**
 * Puts a fetched preview where the pasted link is: a web mention in its place, or a bookmark or
 * embed block (replacing the line when the link was all it held). In a table cell only a mention
 * is offered. Returns false when the link is gone (edited away meanwhile).
 */
export function applyPreview(
  editor: MyNoteEditor,
  pasted: PastedAt,
  choice: LinkChoice,
  preview: LinkPreview,
): boolean {
  const block = editor.getBlock(pasted.blockId) as unknown as EditorBlock | undefined;
  if (!block) return false;
  if (pasted.cell) {
    return (
      choice === 'mention' &&
      mentionInCell(editor, block, { ...pasted, cell: pasted.cell }, preview)
    );
  }
  if (!Array.isArray(block.content)) return false;
  const content = [...(block.content as EditorInline[])];
  const index = findLink(content, pasted.url);
  if (index === -1) return false;

  if (choice === 'mention') {
    content.splice(index, 1, { type: 'webMention', props: webMentionProps(preview) });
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
  pasted: PastedAt,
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
  const items = linkMenuItems(link.url, Boolean(link.cell));
  const [active, setActive] = useState(0);
  const state = useRef({ loading, active, items });
  useEffect(() => {
    state.current = { loading, active, items };
  });

  const choose = (choice: MenuChoice) => {
    if (choice === 'url') {
      onClose();
      return;
    }
    setLoading(choice);
    // The fetch goes on if the menu closes meanwhile; the link changes when it arrives.
    void choosePreview(editor, link, choice).finally(onClose);
  };
  const chooseRef = useRef(choose);
  useEffect(() => {
    chooseRef.current = choose;
  });

  // The focus stays in the editor: the menu takes ↑, ↓, Enter and Escape before it does, and any
  // other key closes the menu, keeping the link, and types as usual.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { loading: busy, active: at, items: list } = state.current;
      if (MODIFIERS.has(event.key)) return;
      if (busy) {
        onClose();
        return;
      }
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const take = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (plain && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        take();
        const step = event.key === 'ArrowDown' ? 1 : list.length - 1;
        setActive((at + step) % list.length);
      } else if (plain && event.key === 'Enter') {
        take();
        chooseRef.current(list[at]!.choice);
      } else if (event.key === 'Escape') {
        take();
        onClose();
      } else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return createPortal(
    <Popover
      at={link.at}
      onClose={() => (state.current.loading ? undefined : onClose())}
      testId="link-menu"
      width={200}
    >
      <div className={styles.linkMenu} role="menu" aria-label="Paste as">
        {loading ? (
          <div className={styles.linkMenuLoading} data-testid="link-menu-loading">
            Loading preview…
          </div>
        ) : (
          <>
            <div className={styles.linkMenuHeading} aria-hidden="true">
              Paste as
            </div>
            {items.map((item, index) => (
              <button
                key={item.choice}
                type="button"
                role="menuitem"
                className={styles.linkMenuItem}
                data-testid={`link-menu-${item.choice}`}
                data-active={index === active ? 'true' : undefined}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(item.choice)}
              >
                {item.label}
              </button>
            ))}
          </>
        )}
      </div>
    </Popover>,
    document.body,
  );
}
