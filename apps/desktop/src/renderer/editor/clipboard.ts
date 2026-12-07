// The in-app clipboard format (ARCHITECTURE.md §3.5, PLAN.md P4.6): blocks in stored form, next
// to HTML and plain text for other apps. Pages travel by ID: a copy is pasted as a copy of the page,
// a cut moves the page (once).
import type { FragmentBlock } from '@mynote/model';

export const MYNOTE_BLOCKS_MIME = 'application/x-mynote-blocks+json';
const MAX_PAYLOAD_CHARS = 8 * 1024 * 1024;

export interface BlocksPayload {
  format: 'mynote-blocks';
  version: 1;
  /** Identifies one copy or cut, so a cut moves its pages only on the first paste. */
  id: string;
  workspaceId: string;
  cut: boolean;
  blocks: FragmentBlock[];
}

export function encodePayload(payload: BlocksPayload): string {
  return JSON.stringify(payload);
}

/** Reads a payload; anything malformed is null (the blocks themselves are checked on paste). */
export function readPayload(text: string | undefined): BlocksPayload | null {
  if (!text || text.length > MAX_PAYLOAD_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const p = value as Partial<BlocksPayload>;
  if (
    p.format !== 'mynote-blocks' ||
    p.version !== 1 ||
    typeof p.id !== 'string' ||
    typeof p.workspaceId !== 'string' ||
    typeof p.cut !== 'boolean' ||
    !Array.isArray(p.blocks)
  ) {
    return null;
  }
  return p as BlocksPayload;
}

const usedCuts = new Set<string>();

/** True the first time a cut payload is pasted: its pages move; later pastes copy them. */
export function takeCut(payload: BlocksPayload): boolean {
  if (!payload.cut || usedCuts.has(payload.id)) return false;
  usedCuts.add(payload.id);
  return true;
}

/** Every string format on the clipboard, for importers and the sample capture. */
export function clipboardFormats(data: DataTransfer | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data) return out;
  for (const type of data.types) {
    if (type === 'Files') continue;
    const value = data.getData(type);
    if (value.length <= MAX_PAYLOAD_CHARS * 2) out[type] = value;
  }
  return out;
}
