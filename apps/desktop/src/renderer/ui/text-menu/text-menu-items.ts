// What the right-click menu on text offers (PLAN.md P13.6): spelling suggestions first, then Add
// to dictionary, then the editing commands, then Translate when text is selected and Collect on a page in the study area (§14.6). A link keeps its own menu (P12.1) with the spelling
// items above it; selected text that cannot be edited offers Copy alone.
import type { EditCommand, TextMenuEvent } from '../../../shared/bridge';

export type TextMenuEntry =
  | { kind: 'suggestion'; word: string }
  | { kind: 'no-suggestions' }
  | { kind: 'add-word'; word: string }
  | { kind: 'edit'; command: EditCommand; enabled: boolean }
  /** Translate the selection (§14.6). */
  | { kind: 'translate' }
  /** Collect the selected phrase into a term (§14.6), on a page in the study area. */
  | { kind: 'collect' }
  /** The link menu's own items go here. */
  | { kind: 'link'; url: string };

export interface TextMenuContext extends Omit<TextMenuEvent, 'x' | 'y'> {
  /** A web link in the editor's text under the pointer. */
  link: string | null;
}

const EDITING: readonly EditCommand[] = ['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll'];

export const EDIT_LABELS: Record<EditCommand, { label: string; hint: string }> = {
  cut: { label: 'Cut', hint: 'Ctrl+X' },
  copy: { label: 'Copy', hint: 'Ctrl+C' },
  paste: { label: 'Paste', hint: 'Ctrl+V' },
  pasteAndMatchStyle: { label: 'Paste as plain text', hint: 'Ctrl+Shift+V' },
  selectAll: { label: 'Select all', hint: 'Ctrl+A' },
};

export function textMenuEntries(
  context: TextMenuContext,
  options: { collect?: boolean } = {},
): TextMenuEntry[] {
  const spelling: TextMenuEntry[] = [];
  const word = context.editable ? context.misspelledWord.trim() : '';
  if (word) {
    if (context.suggestions.length === 0) spelling.push({ kind: 'no-suggestions' });
    for (const suggestion of context.suggestions) {
      spelling.push({ kind: 'suggestion', word: suggestion });
    }
    spelling.push({ kind: 'add-word', word });
  }
  if (context.link) return [...spelling, { kind: 'link', url: context.link }];
  const translate: TextMenuEntry[] = context.selection
    ? [{ kind: 'translate' }, ...(options.collect ? [{ kind: 'collect' } as const] : [])]
    : [];
  if (context.editable) {
    return [
      ...spelling,
      ...EDITING.map((command): TextMenuEntry => ({
        kind: 'edit',
        command,
        enabled: context.can[command],
      })),
      ...translate,
    ];
  }
  return context.selection ? [{ kind: 'edit', command: 'copy', enabled: true }, ...translate] : [];
}
