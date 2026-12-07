// Links between blocks: `mynote://` deep links (ARCHITECTURE.md §9.1) and remapping mentions when
// blocks are copied with new IDs (§8.7).

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const BLOCK_LINK = new RegExp(`^mynote://workspace/(${UUID})/block/(${UUID})$`);
/** Longest link accepted; a real one is 103 characters. */
const MAX_LINK_LENGTH = 200;

export interface BlockLink {
  workspaceId: string;
  blockId: string;
}

/** `mynote://workspace/<workspaceId>/block/<blockId>`. */
export function formatBlockLink(workspaceId: string, blockId: string): string {
  return `mynote://workspace/${workspaceId}/block/${blockId}`;
}

/**
 * Parses a block link strictly: the scheme, two UUIDs and nothing else (no query, fragment, path
 * or surrounding text). IDs come back in lowercase. Anything else is null.
 */
export function parseBlockLink(text: unknown): BlockLink | null {
  if (typeof text !== 'string' || text.length > MAX_LINK_LENGTH) return null;
  const match = BLOCK_LINK.exec(text);
  if (!match) return null;
  return { workspaceId: match[1]!.toLowerCase(), blockId: match[2]!.toLowerCase() };
}

/** The first block link among launch arguments (Windows passes it as a plain argument). */
export function findBlockLinkArgument(argv: readonly string[]): BlockLink | null {
  for (const arg of argv) {
    if (!arg.toLowerCase().startsWith('mynote:')) continue;
    return parseBlockLink(arg);
  }
  return null;
}

/**
 * A copy of stored `content` with every mention whose target is a key of `ids` pointing to the
 * mapped ID instead. Works on any content shape (rich text, table grids), and returns the same
 * value when nothing changed.
 */
export function remapMentions<T>(content: T, ids: ReadonlyMap<string, string>): T {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      let changed = false;
      const out = value.map((item) => {
        const next = walk(item);
        if (next !== item) changed = true;
        return next;
      });
      return changed ? out : value;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (record.type === 'mention' && typeof record.targetId === 'string') {
        const mapped = ids.get(record.targetId);
        return mapped ? { ...record, targetId: mapped } : value;
      }
      let changed = false;
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(record)) {
        const next = walk(item);
        if (next !== item) changed = true;
        out[key] = next;
      }
      return changed ? out : value;
    }
    return value;
  };
  return walk(content) as T;
}

/**
 * Title for a duplicate: `Title (n)` with the smallest n ≥ 1 that no sibling uses. A title that
 * already ends in `(n)` is numbered from its base, so duplicating `Notes (1)` gives `Notes (2)`.
 */
export function duplicateTitle(title: string, siblingTitles: Iterable<string>): string {
  const base = title.replace(/ \(\d+\)$/, '');
  const taken = new Set(siblingTitles);
  for (let n = 1; ; n += 1) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate)) return candidate;
  }
}
