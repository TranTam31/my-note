// What a paste does (ARCHITECTURE.md §3.5, §10, §11.1; PLAN.md P4.5–P4.7, P6.2, P6.3). In order: a
// cell range into a table, MyNote's own block format, Notion's formats, files (stored as assets), a
// `mynote://` link, a lone web link (with the link menu), then BlockNote's sanitized HTML or text. Ordinary pastes give new IDs; migration paste derives stable IDs
// from the source so blocks pasted separately reconnect.
import {
  NOTION_FORMATS,
  parseNotionClipboard,
  sanitizeClipboardFormats,
  type PasteIssue,
} from '@mynote/import';
import {
  blockTypes,
  decodeInline,
  fragmentBlocks,
  migrationId,
  newId,
  parseWebUrl,
  parseBlockLink,
  preparePaste,
  validateFragment,
  type FragmentBlock,
  type Inline,
  type PasteIds,
} from '@mynote/model';
import { useSyncExternalStore } from 'react';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import { filesToStore, mediaBlock, storeFiles } from '../../blocks/media/assets';
import { reportPaste, type PasteReportItem } from '../../dialogs/paste-report/PasteReport';
import {
  clipboardFormats,
  MYNOTE_BLOCKS_MIME,
  readPayload,
  takeCut,
  type BlocksPayload,
} from './clipboard';
import {
  insertFragment,
  type InsertAnchor,
  type InsertContext,
  type PageMode,
} from './fragment-insert';
import { codeBlockHtml, normalizeCodeHtml, normalizeFenceLanguages } from './code-html';
import { insertMediaBlocks } from './media-insert';
import {
  isGrid,
  parseHtmlTable,
  parseTsv,
  pasteIntoTable,
  TABLE_PASTE_LIMITS,
  type TableContentLike,
} from './table-paste';

// ---------------------------------------------------------------------------------------------
// Migration paste: an explicit mode, on until turned off (in memory only).

let migration = false;
let captureNext = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function setMigrationPaste(on: boolean): void {
  migration = on;
  emit();
}

export function useMigrationPaste(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => migration,
  );
}

/** Development builds: the next paste is saved as a sanitized sample instead of pasted (A17). */
export function captureNextPaste(): void {
  captureNext = true;
  notify({ message: 'The next paste will be saved as a clipboard sample.' });
}

// ---------------------------------------------------------------------------------------------

export interface PasteTarget extends InsertContext {
  workspaceId: string | undefined;
  /** Where pasted blocks go (after the selected blocks, or at the caret). */
  anchor: InsertAnchor;
  /** The caret is in a table cell: this table, and the cell. */
  tableCell: { tableId: string; row: number; column: number } | null;
  /** Called with the top-level blocks that were inserted. */
  onInserted?(ids: string[]): void;
  /** A lone web link was pasted as a link into this block: offer the link menu (§10). */
  onLinkPasted?(blockId: string, url: string, cell: { row: number; column: number } | null): void;
}

/** Mention targets in a fragment's content. */
function mentionTargets(blocks: readonly FragmentBlock[]): Set<string> {
  const out = new Set<string>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (record.type === 'mention' && typeof record.targetId === 'string')
        out.add(record.targetId);
      else Object.values(record).forEach(walk);
    }
  };
  for (const block of fragmentBlocks(blocks)) walk(block.content);
  return out;
}

/** IDs that are already taken, in the store or in the editor. */
async function takenIds(target: PasteTarget, ids: readonly string[]): Promise<Set<string>> {
  const taken = new Set(ids.filter((id) => target.editor.getBlock(id)));
  if (ids.length > 0) {
    const result = await request('blocks.resolve', { ids: [...ids] });
    if (result.ok) for (const t of result.value) if (t.state !== 'missing') taken.add(t.id);
  }
  return taken;
}

/**
 * Migration IDs for a fragment from `system`/`scope`: each block gets its derived ID unless that ID
 * is taken (an earlier migrated copy is never overwritten: this copy gets a random ID). Mentions
 * of blocks outside the fragment point at their derived ID; from MyNote itself, only when that
 * block was migrated already (otherwise the original still works).
 */
async function migrationIds(
  target: PasteTarget,
  blocks: readonly FragmentBlock[],
  system: string,
  scope: string,
  fallbackOutside: (id: string) => string | null,
): Promise<PasteIds> {
  const sources = [...new Set(fragmentBlocks(blocks).map((b) => b.id))];
  const outside = [...mentionTargets(blocks)].filter((id) => !sources.includes(id));
  const derived = new Map<string, string>();
  for (const id of [...sources, ...outside]) derived.set(id, await migrationId(system, scope, id));
  const taken = await takenIds(target, [...derived.values()]);
  return {
    idFor: (id) => {
      const d = derived.get(id)!;
      return taken.has(d) ? newId() : d;
    },
    outside: (id) => {
      const d = derived.get(id);
      if (!d) return fallbackOutside(id);
      if (system === 'mynote' && !taken.has(d)) return fallbackOutside(id);
      return d;
    },
  };
}

async function pasteFragment(
  target: PasteTarget,
  blocks: readonly FragmentBlock[],
  ids: PasteIds,
  pageMode: PageMode,
  issues: PasteReportItem[],
): Promise<void> {
  const prepared = preparePaste(blocks, ids);
  const validated = validateFragment(blockTypes, prepared.blocks);
  if (!validated) {
    issues.push({ code: 'invalid-payload', message: 'The copied blocks could not be read.' });
    reportPaste(issues);
    return;
  }
  if (validated.dropped > 0) {
    issues.push({
      code: 'invalid-payload',
      message: `${validated.dropped} block${validated.dropped === 1 ? '' : 's'} could not be pasted: their type or content is not supported.`,
    });
  }
  const sources = new Map([...prepared.idMap].map(([source, local]) => [local, source]));
  const result = await insertFragment(target, validated.blocks, sources, target.anchor, pageMode);
  for (const message of result.pageErrors) issues.push({ code: 'missing-child', message });
  target.onInserted?.(result.inserted);
  reportPaste(issues);
}

function toItems(issues: readonly PasteIssue[]): PasteReportItem[] {
  return issues.map((i) => ({ code: i.code, message: i.message }));
}

/** Mentions in pasted inline text, retargeted like block content. */
function retargetInline(inline: Inline[], ids: PasteIds): Inline[] {
  const prepared = preparePaste(
    [{ id: 'inline', type: 'paragraph', props: {}, content: inline, children: [] }],
    ids,
  );
  return prepared.blocks[0]!.content as Inline[];
}

/** MyNote's own blocks: pasted with new IDs, or moved when they were cut here. */
async function pastePayload(target: PasteTarget, payload: BlocksPayload): Promise<void> {
  const same = payload.workspaceId === target.workspaceId;
  const pageMode: PageMode = !same ? 'drop' : takeCut(payload) ? 'move' : 'copy';
  const keepOutside = (id: string) => (same ? id : null);
  const ids = migration
    ? await migrationIds(target, payload.blocks, 'mynote', payload.workspaceId, keepOutside)
    : {
        idFor: () => newId(),
        outside: keepOutside,
        label: () => 'Link from another workspace',
      };
  await pasteFragment(target, payload.blocks, ids, pageMode, []);
}

function run(task: () => Promise<void>): void {
  void task().catch((error: unknown) => {
    console.error('[paste]', error);
    notify({ message: 'The paste failed.', tone: 'error' });
  });
}

/**
 * Handles a paste event if MyNote has something better to do than BlockNote's default. Returns
 * true when it did (the work may finish asynchronously).
 */
export function handlePaste(event: ClipboardEvent, target: PasteTarget): boolean {
  const formats = clipboardFormats(event.clipboardData);

  if (captureNext && import.meta.env.DEV) {
    captureNext = false;
    run(async () => {
      const result = await request('dev.saveClipboardSample', {
        sample: {
          description: 'Captured in a development build; describe what was copied.',
          captured: 'real',
          isTrusted: event.isTrusted,
          formats: sanitizeClipboardFormats(formats),
        },
      });
      notify(
        result.ok
          ? { message: `Sample saved: ${result.value.path}` }
          : { message: result.error.message, tone: 'error' },
      );
    });
    return true;
  }

  // Inside a code block or an equation's source, a paste is text as it came (Notion does the
  // same); an inline equation's source stays on one line.
  const raw = formats['text/plain'];
  const source = raw === undefined || target.tableCell ? null : caretInSource(target);
  if (raw !== undefined && source) {
    const lines = raw.replace(/\r\n?/g, '\n');
    const text = source === 'inline' ? lines.replace(/\n/g, ' ') : lines;
    target.editor.transact((tr) => tr.insertText(text));
    return true;
  }

  if (target.tableCell) {
    const fromHtml = formats['text/html'] ? parseHtmlTable(formats['text/html']) : null;
    const grid =
      fromHtml && fromHtml.reduce((n, r) => n + r.length, 0) > 1
        ? fromHtml
        : formats['text/plain'] && isGrid(parseTsv(formats['text/plain']))
          ? parseTsv(formats['text/plain'])
          : null;
    if (grid) {
      pasteRange(target, grid);
      return true;
    }
  }

  const payload = readPayload(formats[MYNOTE_BLOCKS_MIME]);
  if (payload && !target.tableCell) {
    run(() => pastePayload(target, payload));
    return true;
  }

  if (formats[NOTION_FORMATS.blocks] !== undefined || formats[NOTION_FORMATS.text] !== undefined) {
    const parsed = parseNotionClipboard(formats);
    const issues = toItems(parsed.issues);
    const label = (id: string) => parsed.labels[id] ?? 'Notion page';
    const idsFor = async (blocks: readonly FragmentBlock[]): Promise<PasteIds> =>
      migration
        ? migrationIds(target, blocks, 'notion', parsed.spaceId ?? 'unknown', () => null)
        : { idFor: () => newId(), outside: () => null, label };
    if (parsed.kind === 'blocks' && !target.tableCell) {
      run(async () =>
        pasteFragment(target, parsed.blocks, await idsFor(parsed.blocks), 'drop', issues),
      );
      return true;
    }
    if (parsed.kind === 'text') {
      run(async () => {
        const holder: FragmentBlock[] = [
          { id: 'inline', type: 'paragraph', props: {}, content: parsed.inline, children: [] },
        ];
        const inline = retargetInline(parsed.inline, await idsFor(holder));
        target.editor.insertInlineContent(decodeInline(inline) as never);
        reportPaste(issues);
      });
      return true;
    }
    // Nothing structured: BlockNote pastes the HTML or text; the report says why.
    reportPaste(issues);
    return false;
  }

  if (!target.tableCell) {
    // VS Code names the language; BlockNote's own handling does not escape the code.
    const vscode = vscodeLanguage(formats['vscode-editor-data']);
    // From a Markdown file, the text is Markdown to read, fences included.
    if (vscode === 'markdown' && raw) {
      target.editor.pasteMarkdown(normalizeFenceLanguages(raw) ?? raw);
      return true;
    }
    if (vscode !== null && raw) {
      target.editor.pasteHTML(codeBlockHtml(raw, vscode));
      return true;
    }
    // Code from web pages, chat apps and Markdown previews: one code block each, language kept.
    const codeHtml = normalizeCodeHtml(formats['text/html'] ?? '');
    if (codeHtml !== null) {
      target.editor.pasteHTML(codeHtml);
      return true;
    }
    // Markdown text with fences: languages the editor knows, or BlockNote throws while reading.
    const fenced = formats['text/html'] ? null : normalizeFenceLanguages(raw ?? '');
    if (fenced !== null) {
      target.editor.pasteMarkdown(fenced);
      return true;
    }
  }

  // Screenshots and files: stored as assets, then inserted as image and file blocks (§10).
  const files = target.tableCell ? [] : filesToStore(event.clipboardData);
  if (files.length > 0) {
    run(async () => {
      // An image block copied with Ctrl+C: its picture comes with the block, which only the main
      // process can read (`clipboard.copyImageBlock`); the block keeps its caption and width.
      const beside = files.length === 1 ? await request('clipboard.readBlocks', {}) : null;
      const copied = beside?.ok ? readPayload(beside.value ?? undefined) : null;
      if (copied) {
        await pastePayload(target, copied);
        return;
      }
      const stored = await storeFiles(files, 'paste');
      const ids = insertMediaBlocks(
        target.editor,
        stored.map((s) => mediaBlock(s)),
        target.anchor,
      );
      target.onInserted?.(ids);
    });
    return true;
  }

  const plain = formats['text/plain']?.trim() ?? '';
  // A `mynote://` link to this workspace pasted on its own becomes a mention (§9.1).
  const link = parseBlockLink(plain);
  if (link && link.workspaceId === target.workspaceId) {
    target.editor.insertInlineContent([
      { type: 'mention', props: { targetId: link.blockId } },
      ' ',
    ] as never);
    return true;
  }

  // A lone web link is pasted as a link; the menu then offers what else it can become (§10).
  // Over selected text, BlockNote's default makes that text the link.
  if (parseWebUrl(plain) && !target.editor.getSelectedText()) {
    const block = target.editor.getTextCursorPosition().block;
    // A table's content is its grid, not rich text: the caret is in one of its cells.
    const cell = target.tableCell
      ? { row: target.tableCell.row, column: target.tableCell.column }
      : null;
    if (Array.isArray(block.content) || (cell && block.type === 'table')) {
      target.editor.insertInlineContent([{ type: 'link', href: plain, content: plain }] as never);
      // In a table cell the menu offers only a mention, or keeps the URL.
      target.onLinkPasted?.(block.id, plain, cell);
      return true;
    }
  }
  return false;
}

/** The language VS Code put on the clipboard with copied code, or null. */
function vscodeLanguage(data: string | undefined): string | null {
  if (!data) return null;
  try {
    const mode = (JSON.parse(data) as { mode?: unknown }).mode;
    return typeof mode === 'string' && mode !== '' ? mode : null;
  } catch {
    return null;
  }
}

/** Whether the caret is in plain source text: a code block, a block or an inline equation. */
function caretInSource(target: PasteTarget): 'block' | 'inline' | null {
  try {
    if (target.editor.prosemirrorState.selection.$from.parent.type.name === 'inlineEquation') {
      return 'inline';
    }
    const type = target.editor.getTextCursorPosition().block.type;
    return type === 'codeBlock' || type === 'equation' ? 'block' : null;
  } catch {
    // No text caret (block selection): not inside any source.
    return null;
  }
}

/** Cell range into the table at the caret, growing it as needed (T2–T5, §2.1). */
function pasteRange(target: PasteTarget, grid: string[][]): void {
  const cell = target.tableCell!;
  const table = target.editor.getBlock(cell.tableId);
  if (!table) return;
  const { content, clipped } = pasteIntoTable(
    table.content as unknown as TableContentLike,
    { row: cell.row, column: cell.column },
    grid,
  );
  target.editor.updateBlock(cell.tableId, { content } as never);
  if (clipped) {
    notify({
      message: `The table can take ${TABLE_PASTE_LIMITS.maxRows} rows and ${TABLE_PASTE_LIMITS.maxColumns} columns per paste: ${clipped.rows} row${clipped.rows === 1 ? '' : 's'} and ${clipped.columns} column${clipped.columns === 1 ? '' : 's'} were left out.`,
    });
  }
}
