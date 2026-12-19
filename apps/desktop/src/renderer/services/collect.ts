// Collecting phrases into terms (ARCHITECTURE.md §14.6, PLAN.md P15.5): Ctrl+Shift+C, Collect in
// the right-click menu or in the translation card, on a page in the English study area. The
// editor reads the selection and the sentence around it, the worker finds or makes the term, and
// a card under the selection asks for the meaning, filled with the phrase's translation when
// translation is on. The page's own text is never changed.
import { useSyncExternalStore } from 'react';
import type { CollectedTerm } from '../../shared/bridge';
import { openEditors, type CollectTarget, type EditorHandle } from '../editor/saving/open-editors';
import { call, errorMessage } from './bridge';
import { notify } from './notices';
import { readSelection } from './translation';
import { bumpRevision, subscribeRevision } from './workspace';

// ---- Which pages are in the study area ----------------------------------------------------

interface StudyPage {
  inStudy: boolean;
  title: string;
}

/** Pages resolved since the last revision: renaming or moving a page clears it. */
const studyPages = new Map<string, StudyPage | Promise<StudyPage>>();
subscribeRevision(() => {
  studyPages.clear();
  // The open editors' pages are looked up again at once, so the menu and the translation card
  // keep knowing them.
  for (const editor of openEditors()) void resolveStudyPage(editor.pageId);
});

function resolveStudyPage(pageId: string): Promise<StudyPage> {
  const known = studyPages.get(pageId);
  if (known) return Promise.resolve(known);
  const pending = call('blocks.resolve', { ids: [pageId] })
    .then(([target]) => ({
      // A term's note is in the study too, but nothing is collected there.
      inStudy: target?.inStudy === true && target.type !== 'term',
      title: target?.title ?? '',
    }))
    .catch(() => ({ inStudy: false, title: '' }));
  studyPages.set(pageId, pending);
  void pending.then((page) => {
    if (studyPages.get(pageId) === pending) studyPages.set(pageId, page);
  });
  return pending;
}

/** Looks the page up ahead of a right-click, so the menu knows at once whether to offer Collect. */
export function primeStudyPage(pageId: string): void {
  void resolveStudyPage(pageId);
}

/** Whether the page is known to be in the study area (false while not looked up yet). */
export function isKnownStudyPage(pageId: string): boolean {
  const known = studyPages.get(pageId);
  return known !== undefined && !(known instanceof Promise) && known.inStudy;
}

/** The editor on screen with the focus, if any: where a text selection to collect would be. */
export function focusedEditor(): EditorHandle | undefined {
  return openEditors().find((e) => e.shown() && e.hasFocus());
}

/** Whether the right-click menu offers Collect: the focused editor's page is in the study. */
export function canOfferCollect(): boolean {
  const editor = focusedEditor();
  return editor !== undefined && isKnownStudyPage(editor.pageId);
}

// ---- The meaning card -----------------------------------------------------------------------

export interface CollectCardState {
  /** A new number for each collect, so an older answer never fills a newer card. */
  id: number;
  /** The selection's rectangle, in window pixels. */
  at: { left: number; top: number; bottom: number };
  term: CollectedTerm;
  /** The sentence as stored, with the phrase's offsets. */
  sentence: string;
  start: number;
  end: number;
  pageTitle: string;
  /** The phrase's translation for the meaning box: loading, the text, or none. */
  suggestion: { status: 'loading' } | { status: 'done'; text: string } | null;
  /** Puts the editor's selection back where it was. */
  restore(): void;
}

let card: CollectCardState | null = null;
let collects = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function useCollectCard(): CollectCardState | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => card,
  );
}

/** Closes the card; `restore` puts the caret back (Enter and Escape do, a click elsewhere not). */
export function closeCollectCard(restore: boolean): void {
  if (!card) return;
  const closing = card;
  card = null;
  emit();
  if (restore) closing.restore();
}

/** Saves the meaning typed in the card, then closes it and puts the caret back. */
export async function saveCollectedMeaning(meaning: string): Promise<void> {
  const current = card;
  if (!current) return;
  closeCollectCard(true);
  if (!meaning.trim()) return;
  try {
    await call('terms.update', { id: current.term.id, meaning });
    bumpRevision();
  } catch (error) {
    notify({ message: errorMessage(error), tone: 'error' });
  }
}

/**
 * Collects the focused editor's selection, if its page is in the study area. Outside it nothing
 * happens (Ctrl+Shift+C does nothing there); a selection that cannot be collected shows why.
 * `meaning` (the translation card's Collect) is saved as the meaning of a term that has none.
 */
export async function collectSelection(options: { meaning?: string } = {}): Promise<void> {
  const editor = focusedEditor();
  if (!editor) return;
  const read = editor.readCollect();
  const rect = readSelection()?.rect;
  const page = await resolveStudyPage(editor.pageId);
  if (!page.inStudy) return;
  if (!read.ok) {
    notify({ message: read.reason });
    return;
  }
  await collect(editor, read.target, rect, page.title, options.meaning);
}

/** Collects a selection read earlier, with a meaning when one is given. */
export type Collector = (meaning?: string) => Promise<void>;

/**
 * Reads the selection now, for collecting later (the translation card's Collect, whose button
 * takes the focus): null when it could not be collected or the page is not in the study area.
 */
export function collectorForSelection(): Collector | null {
  const editor = focusedEditor();
  const page = editor && studyPages.get(editor.pageId);
  if (!editor || !page || page instanceof Promise || !page.inStudy) return null;
  const read = editor.readCollect();
  if (!read.ok) return null;
  const rect = readSelection()?.rect;
  return (meaning) => collect(editor, read.target, rect, page.title, meaning);
}

async function collect(
  editor: EditorHandle,
  target: CollectTarget,
  rect: CollectCardState['at'] | undefined,
  pageTitle: string,
  meaning: string | undefined,
): Promise<void> {
  const id = ++collects;
  // The translation is asked for at once and never delays the card (§14.6). Only the phrase is
  // sent; while translation is off the main process sends nothing and answers translation-off.
  const translation =
    meaning === undefined
      ? call('translation.translate', { text: target.phrase }).then(
          (result) => result.text.trim(),
          () => '',
        )
      : Promise.resolve('');
  if (!(await editor.prepareCollect(target.blockId))) {
    notify({ message: 'The page could not be saved, so nothing was collected.', tone: 'error' });
    return;
  }
  let term: CollectedTerm;
  try {
    term = await call('terms.collect', {
      phrase: target.phrase,
      sentence: target.sentence,
      start: target.start,
      end: target.end,
      blockId: target.blockId,
      pageId: editor.pageId,
    });
  } catch (error) {
    notify({ message: errorMessage(error), tone: 'error' });
    return;
  }
  if (meaning?.trim() && !term.meaning) {
    try {
      term = await call('terms.update', { id: term.id, meaning: meaning.trim().slice(0, 500) });
    } catch (error) {
      notify({ message: errorMessage(error), tone: 'error' });
    }
  }
  bumpRevision();
  if (id !== collects) return;
  const at = rect ?? { left: window.innerWidth / 2 - 180, top: 120, bottom: 120 };
  const asks = !term.meaning && meaning === undefined;
  card = {
    id,
    at,
    term,
    sentence: target.sentence,
    start: target.start,
    end: target.end,
    pageTitle,
    suggestion: asks ? { status: 'loading' } : null,
    restore: () => editor.restoreSelection(target.from, target.to),
  };
  emit();
  if (!asks) return;
  const text = await translation;
  if (card?.id !== id) return;
  card = { ...card, suggestion: text ? { status: 'done', text } : null };
  emit();
}
