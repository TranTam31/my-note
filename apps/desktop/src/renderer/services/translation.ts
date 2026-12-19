// Translating selected text in MyNote's own pages (ARCHITECTURE.md §14.6, PLAN.md P15.3): note
// pages, the side peek, the Journal and its read-only views, dialogs. Ctrl+Shift+X or Translate in
// the right-click menu reads the selection and its rectangle, the main process translates, and a
// card shows the answer under the selection. Web tabs have a card of the main process's own.
import { useSyncExternalStore } from 'react';
import { MAX_TRANSLATION_CHARS, type TranslationResult } from '../../shared/translation';
import { BridgeFailure, call, errorMessage } from './bridge';

export { translationLanguageName } from '../../shared/translation';

export interface TranslationCardState {
  /** A new number for each request, so an older answer never fills a newer card. */
  id: number;
  /** The selection's rectangle, in window pixels. */
  at: { left: number; top: number; bottom: number };
  text: string;
  status: 'loading' | 'done' | 'error';
  result?: TranslationResult;
  error?: string;
}

let card: TranslationCardState | null = null;
let requests = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export interface SelectedText {
  text: string;
  rect: { left: number; top: number; bottom: number };
}

/** The selected text and where it is: in a text box or field, else the page's selection. */
export function readSelection(): SelectedText | null {
  const active = document.activeElement;
  if (
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement && /^(text|search|url|email)?$/i.test(active.type))
  ) {
    const start = active.selectionStart ?? 0;
    const end = active.selectionEnd ?? 0;
    const text = active.value.slice(start, end);
    if (!text.trim()) return null;
    const rect = active.getBoundingClientRect();
    return { text, rect: { left: rect.left, top: rect.top, bottom: rect.bottom } };
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  const range = selection.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) rect = range.getClientRects()[0] ?? rect;
  return { text, rect: { left: rect.left, top: rect.top, bottom: rect.bottom } };
}

/**
 * Translates the selection, if any, into a card. Answers `off` when translation is off (nothing
 * was sent; the caller opens Settings › Translation), `none` when nothing is selected.
 */
export function translateSelection(): Promise<'shown' | 'off' | 'none'> {
  const selected = readSelection();
  if (!selected) return Promise.resolve('none');
  return translateText(selected);
}

export async function translateText(selected: SelectedText): Promise<'shown' | 'off'> {
  const id = ++requests;
  const base = { id, at: selected.rect, text: selected.text };
  if (selected.text.length > MAX_TRANSLATION_CHARS) {
    card = {
      ...base,
      status: 'error',
      error: `Select at most ${MAX_TRANSLATION_CHARS.toLocaleString('en')} characters to translate.`,
    };
    emit();
    return 'shown';
  }
  card = { ...base, status: 'loading' };
  emit();
  try {
    const result = await call('translation.translate', { text: selected.text });
    if (card?.id === id) {
      card = { ...base, status: 'done', result };
      emit();
    }
  } catch (failure) {
    if (failure instanceof BridgeFailure && failure.error.code === 'translation-off') {
      if (card?.id === id) closeTranslation();
      return 'off';
    }
    if (card?.id === id) {
      card = { ...base, status: 'error', error: errorMessage(failure) };
      emit();
    }
  }
  return 'shown';
}

/** Asks again for the card's text (after a failure). */
export function retryTranslation(): void {
  if (card) void translateText({ text: card.text, rect: card.at });
}

export function closeTranslation(): void {
  if (!card) return;
  card = null;
  emit();
}

export function useTranslationCard(): TranslationCardState | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => card,
  );
}
