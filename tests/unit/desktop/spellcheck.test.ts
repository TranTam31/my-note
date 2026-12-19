import type { ContextMenuParams } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  defaultLanguages,
  effectiveSettings,
  knownLanguages,
  textMenuEvent,
} from '../../../apps/desktop/src/main/spellcheck';
import { textMenuEntries } from '../../../apps/desktop/src/renderer/ui/text-menu/text-menu-items';

const AVAILABLE = ['de', 'en-GB', 'en-US', 'fr', 'vi'];

describe('spellcheck languages (PLAN.md P13.6)', () => {
  it('starts with English (US) and the computer languages Electron knows', () => {
    expect(defaultLanguages(AVAILABLE, ['vi-VN', 'en-US'])).toEqual(['en-US', 'vi']);
    // One of each language: British English adds nothing to American.
    expect(defaultLanguages(AVAILABLE, ['en-GB', 'en'])).toEqual(['en-US']);
    expect(defaultLanguages([...AVAILABLE, 'en'], ['en-US', 'en', 'vi'])).toEqual(['en-US', 'vi']);
    expect(defaultLanguages(AVAILABLE, ['ja-JP'])).toEqual(['en-US']);
    expect(defaultLanguages(['fr', 'de'], ['ja'])).toEqual(['fr']);
  });

  it('keeps only known languages, once each, in order', () => {
    expect(knownLanguages(['vi', 'xx', 'en-US', 'vi'], AVAILABLE)).toEqual(['vi', 'en-US']);
    expect(
      knownLanguages(
        Array.from({ length: 12 }, () => 'fr'),
        AVAILABLE,
      ),
    ).toEqual(['fr']);
  });

  it('reads the stored setting, or the defaults', () => {
    expect(effectiveSettings(undefined, AVAILABLE, ['vi'])).toEqual({
      enabled: true,
      languages: ['en-US', 'vi'],
    });
    expect(effectiveSettings({ enabled: false, languages: ['fr'] }, AVAILABLE, ['vi'])).toEqual({
      enabled: false,
      languages: ['fr'],
    });
    // Languages this Electron no longer knows fall back to the defaults.
    expect(effectiveSettings({ enabled: true, languages: ['xx'] }, AVAILABLE, [])).toEqual({
      enabled: true,
      languages: ['en-US'],
    });
  });
});

function params(change: Partial<ContextMenuParams>): ContextMenuParams {
  return {
    x: 10,
    y: 20,
    isEditable: true,
    selectionText: '',
    misspelledWord: '',
    dictionarySuggestions: [],
    mediaType: 'none',
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: true,
      canDelete: false,
      canSelectAll: true,
      canEditRichly: true,
    },
    ...change,
  } as ContextMenuParams;
}

describe('the right-click event passed to the page', () => {
  it('carries the misspelt word, its suggestions and what can be done', () => {
    expect(
      textMenuEvent(
        params({ misspelledWord: 'helo', dictionarySuggestions: ['hello', 'halo', 'help'] }),
      ),
    ).toEqual({
      x: 10,
      y: 20,
      editable: true,
      misspelledWord: 'helo',
      suggestions: ['hello', 'halo', 'help'],
      selection: false,
      can: { cut: false, copy: false, paste: true, pasteAndMatchStyle: true, selectAll: true },
    });
  });

  it('keeps at most five suggestions', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(
      textMenuEvent(params({ misspelledWord: 'x', dictionarySuggestions: many }))?.suggestions,
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('sends nothing for text that is neither editable nor selected', () => {
    expect(textMenuEvent(params({ isEditable: false }))).toBeNull();
    expect(textMenuEvent(params({ isEditable: false, selectionText: '  ' }))).toBeNull();
    expect(textMenuEvent(params({ isEditable: false, mediaType: 'image' }))).toBeNull();
    expect(textMenuEvent(params({ isEditable: false, selectionText: 'words' }))).toMatchObject({
      editable: false,
      selection: true,
    });
  });
});

const CAN_ALL = { cut: true, copy: true, paste: true, pasteAndMatchStyle: true, selectAll: true };

describe('the text menu items', () => {
  it('a misspelt word: suggestions, Add to dictionary, then editing', () => {
    expect(
      textMenuEntries({
        editable: true,
        misspelledWord: 'helo',
        suggestions: ['hello', 'halo'],
        selection: false,
        can: { ...CAN_ALL, cut: false, copy: false },
        link: null,
      }),
    ).toEqual([
      { kind: 'suggestion', word: 'hello' },
      { kind: 'suggestion', word: 'halo' },
      { kind: 'add-word', word: 'helo' },
      { kind: 'edit', command: 'cut', enabled: false },
      { kind: 'edit', command: 'copy', enabled: false },
      { kind: 'edit', command: 'paste', enabled: true },
      { kind: 'edit', command: 'pasteAndMatchStyle', enabled: true },
      { kind: 'edit', command: 'selectAll', enabled: true },
    ]);
  });

  it('a misspelt word without suggestions says so', () => {
    expect(
      textMenuEntries({
        editable: true,
        misspelledWord: 'zzqx',
        suggestions: [],
        selection: false,
        can: CAN_ALL,
        link: null,
      }).slice(0, 2),
    ).toEqual([{ kind: 'no-suggestions' }, { kind: 'add-word', word: 'zzqx' }]);
  });

  it('an input (no spelling): the editing commands, then Translate for selected text', () => {
    expect(
      textMenuEntries({
        editable: true,
        misspelledWord: '',
        suggestions: [],
        selection: true,
        can: CAN_ALL,
        link: null,
      }).map((entry) => (entry.kind === 'edit' ? entry.command : entry.kind)),
    ).toEqual(['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll', 'translate']);
  });

  it('a link: the spelling items above the link menu, no editing commands', () => {
    expect(
      textMenuEntries({
        editable: true,
        misspelledWord: 'Exampel',
        suggestions: ['Example'],
        selection: false,
        can: CAN_ALL,
        link: 'https://lessons.example/a',
      }),
    ).toEqual([
      { kind: 'suggestion', word: 'Example' },
      { kind: 'add-word', word: 'Exampel' },
      { kind: 'link', url: 'https://lessons.example/a' },
    ]);
    expect(
      textMenuEntries({
        editable: true,
        misspelledWord: '',
        suggestions: [],
        selection: false,
        can: CAN_ALL,
        link: 'https://lessons.example/a',
      }),
    ).toEqual([{ kind: 'link', url: 'https://lessons.example/a' }]);
  });

  it('selected text that cannot be edited: Copy and Translate; nothing without a selection', () => {
    const base = { editable: false, misspelledWord: '', suggestions: [], can: CAN_ALL, link: null };
    expect(textMenuEntries({ ...base, selection: true })).toEqual([
      { kind: 'edit', command: 'copy', enabled: true },
      { kind: 'translate' },
    ]);
    expect(textMenuEntries({ ...base, selection: false })).toEqual([]);
  });

  it('offers Collect after Translate only when asked to (a page in the study area)', () => {
    const base = { misspelledWord: '', suggestions: [], can: CAN_ALL, link: null };
    const kinds = (entries: ReturnType<typeof textMenuEntries>) =>
      entries.map((entry) => (entry.kind === 'edit' ? entry.command : entry.kind));
    expect(
      kinds(textMenuEntries({ ...base, editable: true, selection: true }, { collect: true })),
    ).toEqual(['cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll', 'translate', 'collect']);
    expect(kinds(textMenuEntries({ ...base, editable: true, selection: true }))).not.toContain(
      'collect',
    );
    expect(
      kinds(textMenuEntries({ ...base, editable: true, selection: false }, { collect: true })),
    ).not.toContain('collect');
  });
});
