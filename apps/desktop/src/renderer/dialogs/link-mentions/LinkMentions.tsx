// Turn links into mentions (PLAN.md P11.11). Imported Notion links are plain URLs: the export
// writes a link mention exactly like a pasted address, so links whose text is their own address
// are offered as web mentions, and links with words of their own stay links.
// - On the open page (page menu): previews are fetched, then every link changes in one editor
//   transaction, so Ctrl+Z gives them all back.
// - On the whole workspace (Import menu), or on the Journal alone (its ⋯ menu): counted first, then
//   fetched a few at a time and written in batches through the worker, so a cancel keeps what is
//   done; a backup is offered first.
// Links whose preview fails stay URLs; running again finds only the links still bare.
import {
  bareLinkAddresses,
  replaceBareLinks,
  type EditorBlock,
  type LinkPreview,
} from '@mynote/model';
import { useState, useSyncExternalStore } from 'react';
import type { BareLinks } from '../../../shared/bridge';
import { webMentionProps } from '../../blocks/media/WebMention';
import type { MyNoteEditor } from '../../editor/schema';
import { applyChangeEverywhere, flushEditors } from '../../editor/saving/open-editors';
import { call, errorMessage, request } from '../../services/bridge';
import { dismiss, notify } from '../../services/notices';
import { bumpRevision } from '../../services/workspace';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import styles from '../../ui/dialog/Dialog.module.css';
import { backUpNow } from '../import-report/archive';

/** Previews fetched at once. */
const CONCURRENCY = 4;
/** Previews written to the workspace per transaction. */
const BATCH = 25;

export interface FailedLink {
  url: string;
  message: string;
}

const plural = (n: number, word: string, many = `${word}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
const addresses = (n: number) => plural(n, 'address', 'addresses');

/**
 * Fetches a mention preview for each address, a few at a time. `onPreview` gets each one as it
 * arrives; `stopped` ends the run early (fetches under way finish, none start).
 */
export async function fetchMentionPreviews(
  urls: readonly string[],
  options: {
    onPreview?(url: string, preview: LinkPreview): void | Promise<void>;
    onFailed?(failure: FailedLink): void;
    stopped?(): boolean;
  } = {},
): Promise<{ previews: Map<string, LinkPreview>; failed: FailedLink[] }> {
  const previews = new Map<string, LinkPreview>();
  const failed: FailedLink[] = [];
  let next = 0;
  const worker = async () => {
    while (next < urls.length && !options.stopped?.()) {
      const url = urls[next++]!;
      const result = await request('previews.fetch', { url, kind: 'mention' });
      if (result.ok) {
        previews.set(url, result.value);
        await options.onPreview?.(url, result.value);
      } else {
        const failure = { url, message: result.error.message };
        failed.push(failure);
        options.onFailed?.(failure);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));
  return { previews, failed };
}

// ---------------------------------------------------------------------------------------------
// The open page

/** Blocks with rich text, tables, children and columns included. */
function textBlocks(blocks: readonly EditorBlock[], out: EditorBlock[] = []): EditorBlock[] {
  for (const block of blocks) {
    if (Array.isArray(block.content) || block.type === 'table') out.push(block);
    textBlocks(block.children, out);
  }
  return out;
}

/** Turns the bare links of one editor's page into web mentions, as one undo step. */
export async function mentionLinksOnPage(editor: MyNoteEditor): Promise<void> {
  const blocks = textBlocks(editor.document as unknown as EditorBlock[]);
  const urls = [...new Set(blocks.flatMap((block) => bareLinkAddresses(block.content)))];
  if (urls.length === 0) {
    notify({ message: 'No links to turn into mentions on this page.' });
    return;
  }
  const progress = notify({ message: `Fetching ${plural(urls.length, 'preview')}…` }, 600_000);
  let found;
  try {
    found = await fetchMentionPreviews(urls);
  } finally {
    dismiss(progress);
  }
  let links = 0;
  editor.transact(() => {
    for (const { id } of blocks) {
      const block = editor.getBlock(id) as unknown as EditorBlock | undefined;
      if (!block) continue;
      const replaced = replaceBareLinks(block.content, (address) => {
        const preview = found.previews.get(address);
        return preview ? { type: 'webMention', props: webMentionProps(preview) } : undefined;
      });
      if (!replaced) continue;
      editor.updateBlock(id, { content: replaced.content } as never);
      links += replaced.count;
    }
  });
  const kept = found.failed.length;
  notify(
    {
      message:
        links > 0
          ? `Turned ${plural(links, 'link')} into mentions.${kept > 0 ? ` ${addresses(kept)} had no preview and stayed URLs.` : ''}`
          : `No preview could be fetched; the links stayed URLs (${found.failed[0]?.message ?? 'no answer'}).`,
      ...(links === 0 ? { tone: 'error' as const } : {}),
    },
    12_000,
  );
}

// ---------------------------------------------------------------------------------------------
// The whole workspace

/** What the run covers: the workspace, or the Journal (its block's ID). */
export interface LinkRange {
  journalId?: string;
}

type State =
  | { step: 'confirm'; found: BareLinks; range: LinkRange }
  | {
      step: 'running';
      found: BareLinks;
      range: LinkRange;
      fetched: number;
      links: number;
      failed: number;
    }
  | { step: 'done'; links: number; failed: FailedLink[]; cancelled: boolean };

let state: State | null = null;
let cancelled = false;
const listeners = new Set<() => void>();
const set = (next: State | null) => {
  state = next;
  for (const listener of [...listeners]) listener();
};

/**
 * Import → Turn links into mentions (or the Journal's ⋯ menu, for the Journal): counts the bare
 * links and asks first.
 */
export async function turnLinksIntoMentions(range: LinkRange = {}): Promise<void> {
  if (state) return;
  try {
    await flushEditors();
    const found = await call('links.findBare', rootOf(range));
    if (found.links === 0) {
      notify({
        message: `No links to turn into mentions${range.journalId ? ' in the Journal' : ''}: no link has its address as its text.`,
      });
      return;
    }
    set({ step: 'confirm', found, range });
  } catch (error) {
    notify({ message: `Links could not be read: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  }
}

const rootOf = (range: LinkRange) => (range.journalId ? { rootId: range.journalId } : {});

async function run(found: BareLinks, range: LinkRange): Promise<void> {
  cancelled = false;
  let links = 0;
  let fetched = 0;
  const failed: FailedLink[] = [];
  set({ step: 'running', found, range, fetched, links, failed: 0 });
  const pending: { source: string; preview: LinkPreview }[] = [];
  let writing = Promise.resolve();
  const write = () => {
    const batch = pending.splice(0);
    if (batch.length === 0) return writing;
    writing = writing.then(async () => {
      const result = await call('links.mention', { previews: batch, ...rootOf(range) });
      links += result.links;
      await applyChangeEverywhere(result.change);
    });
    return writing;
  };
  try {
    await fetchMentionPreviews(found.urls, {
      stopped: () => cancelled,
      onPreview: async (source, preview) => {
        fetched += 1;
        pending.push({ source, preview });
        if (pending.length >= BATCH) await write();
        if (state?.step === 'running') set({ ...state, fetched, links });
      },
      onFailed: (failure) => {
        fetched += 1;
        failed.push(failure);
        if (state?.step === 'running') set({ ...state, fetched, failed: failed.length });
      },
    });
    await write();
  } catch (error) {
    notify({ message: `Stopped: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  } finally {
    bumpRevision();
    set({ step: 'done', links, failed, cancelled });
  }
}

function close() {
  if (state?.step === 'running') {
    cancelled = true;
    return;
  }
  set(null);
}

export function LinkMentionsDialog() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  const [backingUp, setBackingUp] = useState(false);
  if (!current) return null;
  return (
    <Dialog label="Turn links into mentions" heading onClose={close} testId="link-mentions">
      {current.step === 'confirm' && (
        <>
          <p className={styles.note} data-testid="link-mentions-found">
            {current.range.journalId
              ? `${plural(current.found.links, 'link')} in ${plural(current.found.pages, 'week')} of the Journal`
              : `${plural(current.found.links, 'link')} on ${plural(current.found.pages, 'page')}`}{' '}
            show their address as their text ({addresses(current.found.urls.length)}). Notion’s
            export writes link mentions this way, so they can become mentions with the site’s icon
            and title.
          </p>
          <p className={styles.note}>
            Previews are fetched from the internet, a few at a time. Links with words of their own
            stay links, and a link whose preview fails stays a URL. This cannot be undone from a
            page: a backup first is a good idea.
          </p>
          <div className={styles.footer}>
            <Button
              variant="text"
              disabled={backingUp}
              data-testid="link-mentions-backup"
              onClick={() => {
                setBackingUp(true);
                void backUpNow().finally(() => setBackingUp(false));
              }}
            >
              {backingUp ? 'Backing up…' : 'Back up first…'}
            </Button>
            <Button variant="text" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              data-testid="link-mentions-confirm"
              disabled={backingUp}
              onClick={() => void run(current.found, current.range)}
            >
              Turn into mentions
            </Button>
          </div>
        </>
      )}
      {current.step === 'running' && (
        <>
          <p className={styles.note} data-testid="link-mentions-progress">
            Fetched {current.fetched.toLocaleString('en')} of {addresses(current.found.urls.length)}
            ; {plural(current.links, 'link')} turned into mentions
            {current.failed > 0 ? `, ${current.failed.toLocaleString('en')} failed` : ''}.
          </p>
          <div className={styles.footer}>
            <Button variant="text" data-testid="link-mentions-cancel" onClick={close}>
              {cancelled ? 'Stopping…' : 'Cancel'}
            </Button>
          </div>
        </>
      )}
      {current.step === 'done' && (
        <>
          <p className={styles.note} data-testid="link-mentions-summary">
            {current.cancelled ? 'Stopped. ' : ''}Turned {plural(current.links, 'link')} into
            mentions.
            {current.failed.length > 0
              ? ` ${addresses(current.failed.length)} had no preview and stayed URLs; running this again tries them again.`
              : ''}
          </p>
          {current.failed.length > 0 && (
            <ul className={styles.list} data-testid="link-mentions-failed">
              {current.failed.slice(0, 50).map((failure) => (
                <li key={failure.url} className={styles.note}>
                  {failure.message} <span className={styles.path}>{failure.url}</span>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.footer}>
            <Button variant="primary" data-testid="link-mentions-close" onClick={close}>
              Done
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
