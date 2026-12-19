// Translation of selected text (ARCHITECTURE.md §14.6, PLAN.md P15.2), in the main process only,
// on the person's request. A provider turns text into a translation; the first is Google
// Translate's public web endpoint, which is undocumented and may be limited or changed at any
// time, so the rest of the app knows only `TranslationProvider`. Plain Node (no Electron), so it is
// tested directly against a local server.
import { z } from 'zod';
import {
  DEFAULT_TRANSLATION_SETTINGS,
  MAX_TRANSLATION_CHARS,
  TRANSLATION_LANGUAGES,
  type TranslationErrorCode,
  type TranslationLanguage,
  type TranslationResult,
  type TranslationSettings,
  type TranslationSource,
} from '../shared/translation';

export const TRANSLATE_LIMITS = {
  /** Characters sent in one request; longer text is cut into pieces. */
  pieceChars: 1200,
  /** Time for a whole translation, every piece included. */
  timeoutMs: 10_000,
  /** Bytes read from one answer. */
  answerBytes: 512 * 1024,
  /** Answers kept in memory while the app runs. */
  cacheSize: 100,
} as const;

export class TranslationError extends Error {
  constructor(
    readonly code: TranslationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TranslationError';
  }
}

/** A failure to tell the person; `cause` is kept for the log, never shown. */
function failed(message: string, cause?: unknown): TranslationError {
  const error = new TranslationError('translation-failed', message);
  if (cause !== undefined) (error as { cause?: unknown }).cause = cause;
  return error;
}

export const translationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    from: z.enum(['auto', ...TRANSLATION_LANGUAGES]),
    to: z.enum(TRANSLATION_LANGUAGES),
  })
  .strict();

export interface ProviderAnswer {
  text: string;
  detected?: string | undefined;
}

export interface TranslationProvider {
  /** Stable name (the cache key, and later the setting that picks a provider). */
  readonly id: string;
  translate(
    text: string,
    languages: { from: TranslationSource; to: TranslationLanguage },
    signal: AbortSignal,
  ): Promise<ProviderAnswer>;
}

// ---------------------------------------------------------------------------------------------
// Pieces

/** A sentence's end: its mark, closing quotes or brackets, then a space. */
const SENTENCE_END = /[.!?…。！？]["'”’)\]]*\s/gu;

/**
 * Cuts text into pieces of at most `limit` characters, each ending at a line break, else after a
 * sentence, else at a space, and only as a last resort mid-word (never inside a surrogate pair).
 * A boundary in the first half of a piece is not taken. The pieces joined give the text back.
 */
export function splitPieces(text: string, limit: number = TRANSLATE_LIMITS.pieceChars): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let end = boundary(window, limit);
    if (end === 0) {
      end = limit;
      const last = rest.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
    }
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** Where to end a piece inside `window`, or 0 when no boundary lies in its second half. */
function boundary(window: string, limit: number): number {
  const half = limit / 2;
  const line = window.lastIndexOf('\n');
  if (line + 1 > half) return line + 1;
  let sentence = 0;
  for (const match of window.matchAll(SENTENCE_END)) sentence = match.index + match[0].length;
  if (sentence > half) return sentence;
  const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'));
  if (space + 1 > half) return space + 1;
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Google Translate's public web endpoint

export const GOOGLE_WEB_URL = 'https://translate.googleapis.com/translate_a/single';

export interface GoogleWebDeps {
  /**
   * Development and test builds only: sends the request to a local stand-in for the web, or
   * returns null to refuse it (hidden test windows without one never reach the web).
   */
  rewrite?: ((url: URL) => URL | null) | undefined;
}

/**
 * Translates each piece in order with `client=gtx` (no key, no account) and joins them with the
 * source's own spacing. The request carries the text and the languages, nothing else: Node's
 * fetch sends no cookies and no referrer, and redirects are refused, so it reaches the fixed host
 * only.
 */
export function googleWebProvider(deps: GoogleWebDeps = {}): TranslationProvider {
  return {
    id: 'google-web',
    async translate(text, { from, to }, signal) {
      const parts: string[] = [];
      let detected: string | undefined;
      for (const piece of splitPieces(text)) {
        const core = piece.trim();
        if (!core) {
          parts.push(piece);
          continue;
        }
        const leading = /^\s*/u.exec(piece)![0];
        const trailing = /\s*$/u.exec(piece)![0];
        const answer = await requestPiece(core, from, to, signal, deps);
        parts.push(leading + answer.text.trim() + trailing);
        detected ??= answer.detected;
      }
      return { text: parts.join(''), detected };
    },
  };
}

async function requestPiece(
  text: string,
  from: TranslationSource,
  to: TranslationLanguage,
  signal: AbortSignal,
  deps: GoogleWebDeps,
): Promise<ProviderAnswer> {
  const url = new URL(GOOGLE_WEB_URL);
  url.search = new URLSearchParams({
    client: 'gtx',
    sl: from,
    tl: to,
    dt: 't',
    q: text,
  }).toString();
  const target = deps.rewrite ? deps.rewrite(url) : url;
  if (!target) throw failed('Translation does not reach the web in test builds.');
  let response: Response;
  try {
    response = await fetch(target, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      signal,
    });
  } catch (error) {
    throw signal.aborted ? timedOut() : failed('Google Translate could not be reached.', error);
  }
  if (response.status === 429) {
    await response.body?.cancel();
    throw new TranslationError(
      'translation-limited',
      'Google Translate is refusing requests for now. Try again later.',
    );
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw failed(`Google Translate answered with status ${response.status}.`);
  }
  const body = await readLimited(response, signal);
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw failed('Google Translate gave an answer MyNote cannot read.');
  }
  return parseGoogleAnswer(data);
}

function timedOut(): TranslationError {
  return new TranslationError('translation-timeout', 'Google Translate took too long to answer.');
}

async function readLimited(response: Response, signal: AbortSignal): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > TRANSLATE_LIMITS.answerBytes) {
        await reader.cancel();
        throw failed('Google Translate gave an answer too large to read.');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof TranslationError) throw error;
    throw signal.aborted ? timedOut() : failed('The answer could not be read.');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads `[[[translation, source, …], …], _, detected, …]`: the translated sentences joined in
 * order, and the detected language when it is a language code.
 */
export function parseGoogleAnswer(data: unknown): ProviderAnswer {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw failed('Google Translate gave an answer MyNote cannot read.');
  }
  const text = (data[0] as unknown[])
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
  if (!text.trim()) throw failed('Google Translate gave an empty translation.');
  const detected =
    typeof data[2] === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(data[2])
      ? data[2]
      : undefined;
  return { text, detected };
}

// ---------------------------------------------------------------------------------------------
// The translator: settings, limits and the cache

export interface TranslatorOptions {
  provider: TranslationProvider;
  /** The stored setting, or undefined for the defaults. */
  stored(): TranslationSettings | undefined;
  save(settings: TranslationSettings): void;
  /** Tests only: a shorter deadline. */
  timeoutMs?: number;
}

export class Translator {
  private readonly cache = new Map<string, ProviderAnswer>();

  constructor(private readonly options: TranslatorOptions) {}

  settings(): TranslationSettings {
    return { ...DEFAULT_TRANSLATION_SETTINGS, ...this.options.stored() };
  }

  set(change: Partial<TranslationSettings>): TranslationSettings {
    const next: TranslationSettings = {
      enabled: change.enabled ?? this.settings().enabled,
      from: change.from ?? this.settings().from,
      to: change.to ?? this.settings().to,
    };
    this.options.save(next);
    return next;
  }

  /** Translates `text` with the current settings; refused while translation is off. */
  async translate(text: string): Promise<TranslationResult> {
    const { enabled, from, to } = this.settings();
    if (!enabled) {
      throw new TranslationError(
        'translation-off',
        'Translation is off. Turn it on in Settings › Translation.',
      );
    }
    if (!text.trim()) throw failed('There is no text to translate.');
    if (text.length > MAX_TRANSLATION_CHARS) {
      throw failed(
        `Select at most ${MAX_TRANSLATION_CHARS.toLocaleString('en')} characters to translate.`,
      );
    }
    const { provider } = this.options;
    const key = JSON.stringify([provider.id, from, to, text]);
    let answer = this.cache.get(key);
    if (answer) {
      // Most recently used last, so the oldest goes first.
      this.cache.delete(key);
    } else {
      const signal = AbortSignal.timeout(this.options.timeoutMs ?? TRANSLATE_LIMITS.timeoutMs);
      try {
        answer = await provider.translate(text, { from, to }, signal);
      } catch (error) {
        if (error instanceof TranslationError) throw error;
        throw signal.aborted ? timedOut() : failed('The translation failed.', error);
      }
    }
    this.cache.set(key, answer);
    while (this.cache.size > TRANSLATE_LIMITS.cacheSize) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    return {
      text: answer.text,
      ...(answer.detected ? { detected: answer.detected } : {}),
      from,
      to,
    };
  }
}
