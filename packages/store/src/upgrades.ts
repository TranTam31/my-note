// One-time upgrades of stored blocks when MyNote learns a type it used to keep as a read-only
// fallback box (§7.4, PLAN P11.13). The box kept its source record for this: nothing is imported
// again. Runs at open, once per workspace and upgrade version, in one transaction.
import {
  alertCalloutProps,
  blockTypes,
  calloutIcon,
  codeContent,
  COLORS,
  DEFAULT_CALLOUT_ICON,
  blockSearchText,
  keysBetween,
  notionRecordWebBlock,
  type Registry,
} from '@mynote/model';
import type { SqliteConnection } from './workspace';

const UPGRADE_KEY = 'fallback_upgrade_version';
/**
 * Raise when another source type becomes convertible. 1: divider, code, quote. 2: callout. 3: block
 * equation (inline equations were imported as inline code, which cannot be told apart from real
 * code, so they stay as they are). 4: bookmarks, embeds, Google Drive files and YouTube videos
 * pasted from Notion (P11.12), from the record the box kept.
 */
export const FALLBACK_UPGRADE_VERSION = 4;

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

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** `gray_background` → a background colour, `red` → a text colour, as Notion names them. */
function notionColorProps(name: unknown): Record<string, string> {
  if (typeof name !== 'string') return {};
  const background = name.endsWith('_background');
  const base = background ? name.slice(0, -'_background'.length) : name;
  if (base === 'default' || !(COLORS as readonly string[]).includes(base)) return {};
  return background ? { backgroundColor: base } : { textColor: base };
}

/**
 * A callout box's icon and colour: `icon`/`color` (Notion export), the record's `format` (Notion
 * paste) or `kind` (a Markdown alert). An icon MyNote cannot show (an image) becomes the default.
 */
function calloutProps(source: unknown): Record<string, unknown> {
  const data = record(source);
  if (typeof data.kind === 'string') return alertCalloutProps(data.kind);
  const format = record(data.format);
  const icon = calloutIcon(data.icon ?? format.page_icon) ?? DEFAULT_CALLOUT_ICON;
  return {
    ...notionColorProps(data.color ?? format.block_color),
    ...(icon === DEFAULT_CALLOUT_ICON ? {} : { icon }),
  };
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
    case 'equation':
      return { type: 'equation', props: {}, content: codeContent(text) };
    case 'quote':
    case 'callout':
      return {
        type: props.sourceType,
        props: props.sourceType === 'callout' ? calloutProps(props.source) : {},
        content: text === '' ? [] : [{ type: 'text', text, styles: {} }],
      };
    case 'bookmark':
    case 'embed':
    case 'drive':
    case 'video': {
      // Only Notion paste made these boxes; its record holds the address.
      const web = props.sourceSystem === 'notion' ? notionRecordWebBlock(props.source) : null;
      return web && { type: web.type, props: web.props, content: null };
    }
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
        blockSearchText(text, converted.content),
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
