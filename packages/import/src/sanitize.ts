// Makes a captured clipboard sample safe to commit as a test fixture (PLAN.md P4.7): IDs replaced
// consistently (the same ID always gets the same placeholder, so links inside the sample still
// match), people and workspace records dropped, emails and signed file URLs removed.

const UUID_DASHED = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const UUID_PLAIN = /\b[0-9a-f]{32}\b/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_QUERY = /(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/gi;

/** Record tables and keys that describe people or the workspace rather than the content. */
const DROPPED_TABLES = new Set([
  'notion_user',
  'user_root',
  'user_settings',
  'space',
  'space_view',
  'team',
  'bot',
]);
const DROPPED_KEYS = new Set([
  'created_by_id',
  'created_by_table',
  'last_edited_by_id',
  'last_edited_by_table',
  'permissions',
  'email',
  'name',
  'given_name',
  'family_name',
  'profile_photo',
  'workspace_name',
  'crdt_data',
  'crdt_format_version',
]);

export interface ClipboardSample {
  /** What was copied, in words. */
  description: string;
  /** `real`: captured from the app; `synthetic`: written by hand after the documented shapes. */
  captured: 'real' | 'synthetic';
  /** Whether the paste event was trusted (A17), when captured. */
  isTrusted?: boolean;
  formats: Record<string, string>;
}

export function createIdReplacer(): (text: string) => string {
  const ids = new Map<string, string>();
  const placeholder = (raw: string): string => {
    const key = raw.replace(/-/g, '').toLowerCase();
    let hex = ids.get(key);
    if (!hex) {
      const n = (ids.size + 1).toString(16).padStart(12, '0');
      hex = `00000000000040008000${n}`;
      ids.set(key, hex);
    }
    return raw.includes('-')
      ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
      : hex;
  };
  return (text) => text.replace(UUID_DASHED, placeholder).replace(UUID_PLAIN, placeholder);
}

function scrubJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (DROPPED_KEYS.has(key) || DROPPED_TABLES.has(key)) continue;
      out[key] = scrubJson(item);
    }
    return out;
  }
  return value;
}

/** Sanitizes every format of a sample; JSON formats are also stripped of people and workspace records. */
export function sanitizeClipboardFormats(
  formats: Readonly<Record<string, string>>,
): Record<string, string> {
  const replaceIds = createIdReplacer();
  const out: Record<string, string> = {};
  for (const [type, raw] of Object.entries(formats)) {
    let text = raw;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed !== null && typeof parsed === 'object') text = JSON.stringify(scrubJson(parsed));
    } catch {
      // Not JSON (HTML, plain text): only the text replacements below apply.
    }
    out[type] = replaceIds(text).replace(EMAIL, 'someone@example.com').replace(URL_QUERY, '$1');
  }
  return out;
}
