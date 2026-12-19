// Translation of selected text (ARCHITECTURE.md §14.6, PLAN.md P15.2): what the renderer, the
// preload and the main process share. The main process translates; the renderer never reaches the
// network.

/** Languages offered in Settings › Translation, as Google Translate names them. */
export const TRANSLATION_LANGUAGES = [
  'ar',
  'cs',
  'da',
  'de',
  'el',
  'en',
  'es',
  'fi',
  'fr',
  'hi',
  'hu',
  'id',
  'it',
  'ja',
  'km',
  'ko',
  'lo',
  'ms',
  'nl',
  'no',
  'pl',
  'pt',
  'ro',
  'ru',
  'sv',
  'th',
  'tr',
  'uk',
  'vi',
  'zh-CN',
  'zh-TW',
] as const;

export type TranslationLanguage = (typeof TRANSLATION_LANGUAGES)[number];

/** The source language: one of the languages, or `auto` (the service detects it). */
export type TranslationSource = TranslationLanguage | 'auto';

/** Settings › Translation, per device (`translation` in `settings.json`). */
export interface TranslationSettings {
  /** Off until the person turns it on: nothing is sent anywhere while off. */
  enabled: boolean;
  from: TranslationSource;
  to: TranslationLanguage;
}

export const DEFAULT_TRANSLATION_SETTINGS: TranslationSettings = {
  enabled: false,
  from: 'auto',
  to: 'vi',
};

/** At most this many characters are translated at once. */
export const MAX_TRANSLATION_CHARS = 5000;

export interface TranslationResult {
  /** The translation, with the source's own spacing and line breaks. */
  text: string;
  /** The source language the service found, when it says (`en`). */
  detected?: string;
  from: TranslationSource;
  to: TranslationLanguage;
}

/** Why a translation failed (the bridge error's `code`). */
export type TranslationErrorCode =
  'translation-off' | 'translation-failed' | 'translation-limited' | 'translation-timeout';
