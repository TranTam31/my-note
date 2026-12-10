// Spellcheck (PLAN.md P13.6, ARCHITECTURE.md §9.4). On Windows, Chromium checks with the Windows
// spell checking API for every language Windows has installed; for any other language it would
// download a Hunspell dictionary from Google. MyNote never makes that request: the download address
// points at a folder on this computer, so those languages fail at once and are shown as not
// installed in Windows. The setting is per device (`settings.json`); the personal dictionary is
// Chromium's own, in the profile (`Custom Dictionary.txt`), never in Windows' dictionaries.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ContextMenuParams, Session } from 'electron';
import { z } from 'zod';
import {
  MAX_SPELLCHECK_LANGUAGES,
  type SpellcheckLanguageStatus,
  type SpellcheckSettings,
  type SpellcheckState,
  type TextMenuEvent,
} from '../shared/bridge';

export const spellcheckSettingsSchema = z
  .object({ enabled: z.boolean(), languages: z.array(z.string()).max(MAX_SPELLCHECK_LANGUAGES) })
  .strict();

/** How long `state()` waits for Chromium to say whether new languages can be checked. */
const STATUS_WAIT_MS = 1500;

/**
 * The languages to check when nothing is set: English (US), then the computer's own languages
 * that Electron knows (by full code, else by the language alone: `vi-VN` → `vi`).
 */
export function defaultLanguages(
  available: readonly string[],
  preferred: readonly string[],
): string[] {
  const known = new Map(available.map((code) => [code.toLowerCase(), code]));
  const chosen: string[] = [];
  const add = (code: string | undefined) => {
    if (!code || chosen.length >= MAX_SPELLCHECK_LANGUAGES) return;
    // `en` adds nothing to `en-US` (or the other way round): one of each language.
    const base = code.split('-')[0];
    if (chosen.some((other) => other.split('-')[0] === base)) return;
    chosen.push(code);
  };
  add(known.get('en-us'));
  for (const language of preferred) {
    const lower = language.toLowerCase();
    add(known.get(lower) ?? known.get(lower.split('-')[0] ?? ''));
  }
  return chosen.length > 0 ? chosen : available.slice(0, 1);
}

/** The asked languages that Electron knows, once each, in order, at most the limit. */
export function knownLanguages(asked: readonly string[], available: readonly string[]): string[] {
  const set = new Set(available);
  return [...new Set(asked.filter((code) => set.has(code)))].slice(0, MAX_SPELLCHECK_LANGUAGES);
}

/** Settings as stored, or the defaults; languages Electron does not know are dropped. */
export function effectiveSettings(
  stored: SpellcheckSettings | undefined,
  available: readonly string[],
  preferred: readonly string[],
): SpellcheckSettings {
  const languages = stored ? knownLanguages(stored.languages, available) : [];
  return {
    enabled: stored?.enabled ?? true,
    languages: languages.length > 0 ? languages : defaultLanguages(available, preferred),
  };
}

/**
 * What MyNote's menu needs from Chromium's context menu parameters, or null when there is nothing
 * to offer (a right-click on text that is neither editable nor selected).
 */
export function textMenuEvent(params: ContextMenuParams): TextMenuEvent | null {
  const selection = params.selectionText.trim() !== '';
  if (!params.isEditable && !selection) return null;
  if (params.mediaType !== 'none' && !params.isEditable) return null;
  const flags = params.editFlags;
  return {
    x: params.x,
    y: params.y,
    editable: params.isEditable,
    misspelledWord: params.isEditable ? params.misspelledWord : '',
    suggestions: params.isEditable ? params.dictionarySuggestions.slice(0, 5) : [],
    selection,
    can: {
      cut: flags.canCut,
      copy: flags.canCopy,
      paste: flags.canPaste,
      pasteAndMatchStyle: flags.canPaste,
      selectAll: flags.canSelectAll,
    },
  };
}

export interface SpellcheckOptions {
  session: Session;
  /** The profile folder; dictionaries MyNote does not ship are looked for (never fetched) here. */
  userData: string;
  stored(): SpellcheckSettings | undefined;
  save(settings: SpellcheckSettings): void;
  /** The computer's languages, most preferred first (`app.getPreferredSystemLanguages()`). */
  preferred: readonly string[];
}

export class Spellcheck {
  private readonly status = new Map<string, SpellcheckLanguageStatus>();
  private readonly waiting = new Set<() => void>();
  private settings: SpellcheckSettings = { enabled: true, languages: [] };

  constructor(private readonly options: SpellcheckOptions) {}

  /** Before any window exists: no downloads, then the setting. */
  start(): void {
    const { session } = this.options;
    // A folder on this computer, never the web: Chromium's dictionary download fails at once.
    session.setSpellCheckerDictionaryDownloadURL(
      `${pathToFileURL(join(this.options.userData, 'Dictionaries')).href}/`,
    );
    session.on('spellcheck-dictionary-initialized', (_event, code) => this.mark(code, 'ready'));
    session.on('spellcheck-dictionary-download-failure', (_event, code) =>
      this.mark(code, 'unavailable'),
    );
    this.settings = effectiveSettings(
      this.options.stored(),
      session.availableSpellCheckerLanguages,
      this.options.preferred,
    );
    this.apply();
  }

  async state(): Promise<SpellcheckState> {
    if (this.settings.enabled) await this.settled();
    const { session } = this.options;
    const status: Record<string, SpellcheckLanguageStatus> = {};
    for (const code of this.settings.languages) status[code] = this.status.get(code) ?? 'loading';
    const words = await session.listWordsInSpellCheckerDictionary();
    return {
      ...this.settings,
      languages: [...this.settings.languages],
      available: [...session.availableSpellCheckerLanguages],
      status,
      words: [...words].sort((a, b) => a.localeCompare(b)),
    };
  }

  set(change: { enabled?: boolean | undefined; languages?: string[] | undefined }): void {
    const available = this.options.session.availableSpellCheckerLanguages;
    const languages =
      change.languages === undefined
        ? this.settings.languages
        : knownLanguages(change.languages, available);
    this.settings = {
      enabled: change.enabled ?? this.settings.enabled,
      languages: languages.length > 0 ? languages : this.settings.languages,
    };
    this.options.save({ ...this.settings, languages: [...this.settings.languages] });
    this.apply();
  }

  addWord(word: string): void {
    this.options.session.addWordToSpellCheckerDictionary(word);
  }

  removeWord(word: string): void {
    this.options.session.removeWordFromSpellCheckerDictionary(word);
  }

  private apply(): void {
    const { session } = this.options;
    for (const code of this.settings.languages) {
      if (!this.status.has(code)) this.status.set(code, 'loading');
    }
    // Languages first: setting them turns checking back on.
    session.setSpellCheckerLanguages(this.settings.languages);
    session.setSpellCheckerEnabled(this.settings.enabled);
  }

  private mark(code: string, status: SpellcheckLanguageStatus): void {
    // A language Windows has is reported ready even after its (skipped) download "began".
    if (this.status.get(code) === 'ready' && status === 'unavailable') return;
    this.status.set(code, status);
    for (const resolve of [...this.waiting]) resolve();
  }

  /** Until every chosen language is known to be ready or not, or the wait runs out. */
  private settled(): Promise<void> {
    const pending = () =>
      this.settings.languages.some(
        (code) => this.status.get(code) !== 'ready' && this.status.get(code) !== 'unavailable',
      );
    if (!pending()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        if (pending()) return;
        finish();
      };
      const finish = () => {
        clearTimeout(timer);
        this.waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(finish, STATUS_WAIT_MS);
      this.waiting.add(done);
    });
  }
}
