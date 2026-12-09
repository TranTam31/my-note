// One-time upgrades of stored blocks when MyNote learns a type it used to keep as a read-only
// fallback box (§7.4, PLAN P11.9). The box kept its source record for this: nothing is imported
// again. Runs at open, once per workspace and upgrade version, in one transaction.
import { blockTypes, codeContent, foldForSearch, keysBetween, type Registry } from '@mynote/model';
import type { SqliteConnection } from './workspace';

const UPGRADE_KEY = 'fallback_upgrade_version';
/** Raise when another source type becomes convertible (P11: callout, equation, columns). */
export const FALLBACK_UPGRADE_VERSION = 1;

/** Source systems whose boxes these rules understand (Notion export and paste, Markdown). */
const SOURCES = new Set(['notion', 'markdown']);

interface FallbackRow {
  seq: number;
  id: string;
  parent_id: string | null;
  sort_key: string;
  props: string;
}

interface Converted {
  type: string;
  props: Record<string, unknown>;
  content: unknown[] | null;
}

/** The language a box recorded: `language` (export, Markdown) or Notion's rich text (paste). */
function sourceLanguage(source: unknown): string {
  if (!source || typeof source !== 'object') return '';
  const record = source as Record<string, unknown>;
  if (typeof record.language === 'string') return record.language.trim().slice(0, 100);
  const properties = record.properties as Record<string, unknown> | undefined;
  const rich = properties?.language;
  if (!Array.isArray(rich)) return '';
  return rich
    .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
    .join('')
    .trim()
    .slice(0, 100);
}

/** What a box becomes, or null when its type is not convertible yet. */
export function convertFallback(props: Record<string, unknown>): Converted | null {
  if (!SOURCES.has(String(props.sourceSystem))) return null;
  const text = typeof props.text === 'string' ? props.text : '';
  switch (props.sourceType) {
    case 'divider':
      return { type: 'divider', props: {}, content: null };
    case 'code': {
      const language = sourceLanguage(props.source);
      return {
        type: 'codeBlock',
        props: language ? { language } : {},
        content: codeContent(text),
      };
    }
    case 'quote':
      return {
        type: 'quote',
        props: {},
        content: text === '' ? [] : [{ type: 'text', text, styles: {} }],
      };
    default:
      return null;
  }
}

/**
 * Turns fallback boxes of types MyNote now edits into those types. A converted block that holds
 * no children (divider, code) hands its children to its parent, right after itself. Returns how
 * many blocks changed.
 */
export function upgradeFallbackBlocks(
  sqlite: SqliteConnection,
  registry: Registry = blockTypes,
): number {
  const stored = sqlite
    .prepare<[string], { value: string }>('SELECT value FROM meta WHERE key = ?')
    .get(UPGRADE_KEY);
  if (stored && Number(stored.value) >= FALLBACK_UPGRADE_VERSION) return 0;
  let changed = 0;
  sqlite.transaction(() => {
    const rows = sqlite
      .prepare<[], FallbackRow>(
        "SELECT seq, id, parent_id, sort_key, props FROM blocks WHERE type = 'fallback'",
      )
      .all();
    const update = sqlite.prepare(
      'UPDATE blocks SET type = ?, props = ?, content = ?, text = ?, search_text = ? WHERE seq = ?',
    );
    const children = sqlite.prepare<[string], { seq: number }>(
      'SELECT seq FROM blocks WHERE parent_id = ? ORDER BY sort_key',
    );
    const nextKey = sqlite.prepare<[string, string], { sort_key: string }>(
      'SELECT sort_key FROM blocks WHERE parent_id = ? AND sort_key > ? ORDER BY sort_key LIMIT 1',
    );
    const move = sqlite.prepare('UPDATE blocks SET parent_id = ?, sort_key = ? WHERE seq = ?');
    for (const row of rows) {
      let props: Record<string, unknown>;
      try {
        props = JSON.parse(row.props) as Record<string, unknown>;
      } catch {
        continue;
      }
      const converted = convertFallback(props);
      if (!converted) continue;
      const definition = registry.get(converted.type);
      if (!definition) continue;
      // A box whose data the new type refuses stays a box.
      if (!definition.props.safeParse(converted.props).success) continue;
      if (definition.content && !definition.content.safeParse(converted.content).success) continue;
      const text = definition.text({ props: converted.props, content: converted.content });
      update.run(
        converted.type,
        JSON.stringify(converted.props),
        converted.content === null ? null : JSON.stringify(converted.content),
        text,
        foldForSearch(text),
        row.seq,
      );
      changed += 1;
      if (definition.canContain !== 'none' || row.parent_id === null) continue;
      const kids = children.all(row.id);
      if (kids.length === 0) continue;
      const after = nextKey.get(row.parent_id, row.sort_key)?.sort_key ?? null;
      const keys = keysBetween(row.sort_key, after, kids.length);
      kids.forEach((kid, index) => move.run(row.parent_id, keys[index], kid.seq));
    }
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(UPGRADE_KEY, String(FALLBACK_UPGRADE_VERSION));
  })();
  return changed;
}
