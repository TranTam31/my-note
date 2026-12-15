// Blocks in stored form, detached from any page: what the in-app clipboard carries, what
// importers produce, and what a paste or duplicate inserts (ARCHITECTURE.md §3.5, §8.7).
import { z } from 'zod';
import { allowsChild, type EditorBlock, type Registry } from './registry';
import { encodeEditorBlock } from './rows';
import { newId } from './uuid';

export interface FragmentBlock {
  /** The block's ID where it came from (MyNote, or the source system's ID). */
  id: string;
  type: string;
  props: unknown;
  content: unknown;
  children: FragmentBlock[];
}

/** Limits for any fragment that arrives from outside (§11.1). */
export const FRAGMENT_LIMITS = {
  maxRoots: 2_000,
  maxBlocks: 20_000,
  maxDepth: 64,
} as const;

/** Editor blocks → fragment. Page blocks are carried by ID only: the page itself stays in the store. */
export function fragmentFromEditorBlocks(
  registry: Registry,
  blocks: readonly EditorBlock[],
): FragmentBlock[] {
  return blocks.map((block) => {
    const encoded = encodeEditorBlock(registry, block, null);
    return {
      id: block.id,
      type: encoded.type,
      props: encoded.props,
      content: encoded.content,
      children: encoded.placementOnly ? [] : fragmentFromEditorBlocks(registry, block.children),
    };
  });
}

/** Fragment → editor blocks (IDs as they are in the fragment). */
export function fragmentToEditorBlocks(
  registry: Registry,
  blocks: readonly FragmentBlock[],
): EditorBlock[] {
  return blocks.map((block) => {
    const definition = registry.get(block.type);
    if (!definition?.editor) throw new Error(`Block type ${block.type} cannot be edited here.`);
    const { props, content } = definition.editor.decode({
      props: block.props,
      content: block.content,
    });
    return {
      id: block.id,
      type: definition.editor.editorType,
      props,
      content,
      children: fragmentToEditorBlocks(registry, block.children),
    };
  });
}

/** Every block of a fragment, parents before children. */
export function fragmentBlocks(blocks: readonly FragmentBlock[]): FragmentBlock[] {
  const out: FragmentBlock[] = [];
  const walk = (list: readonly FragmentBlock[]) => {
    for (const block of list) {
      out.push(block);
      walk(block.children);
    }
  };
  walk(blocks);
  return out;
}

const nodeShape: z.ZodType<FragmentBlock> = z.lazy(() =>
  z
    .object({
      id: z.string().min(1).max(200),
      type: z.string().min(1).max(100),
      props: z.unknown(),
      content: z.unknown(),
      children: z.array(nodeShape),
    })
    .strict(),
) as z.ZodType<FragmentBlock>;

export interface ValidatedFragment {
  blocks: FragmentBlock[];
  /** Blocks left out: unknown types, invalid data, places that may not hold them, over the limits. */
  dropped: number;
}

/**
 * Checks a fragment from outside the editor against the registry: known editable types, valid
 * props and content, children that their parent may hold, and the size limits. Invalid blocks are
 * left out with their subtree (counted in `dropped`); a malformed shape gives null.
 */
export function validateFragment(registry: Registry, value: unknown): ValidatedFragment | null {
  const parsed = z.array(nodeShape).safeParse(value);
  if (!parsed.success) return null;
  let count = 0;
  let dropped = 0;
  const walk = (
    list: readonly FragmentBlock[],
    parentType: string | null,
    depth: number,
  ): FragmentBlock[] => {
    const out: FragmentBlock[] = [];
    for (const block of list) {
      const definition = registry.get(block.type);
      const parent = parentType === null ? null : registry.get(parentType);
      // A block that lives only inside certain parents (a column copied on its own) gives its
      // blocks to wherever the fragment is pasted.
      if (parentType === null && definition?.onlyIn) {
        out.push(...walk(block.children, null, depth));
        continue;
      }
      const props = definition?.props.safeParse(block.props);
      const content = definition?.content
        ? definition.content.safeParse(block.content)
        : { success: block.content === null || block.content === undefined, data: null };
      const ok =
        definition?.editor !== undefined &&
        definition.type !== 'workspace' &&
        props?.success === true &&
        content.success &&
        (parent === null || parent === undefined || allowsChild(parent, definition)) &&
        depth < FRAGMENT_LIMITS.maxDepth &&
        count < FRAGMENT_LIMITS.maxBlocks;
      if (!ok) {
        dropped += 1 + fragmentBlocks(block.children).length;
        continue;
      }
      count += 1;
      out.push({
        id: block.id,
        type: block.type,
        props: props.data,
        content: definition.content ? content.data : null,
        children: definition.placementOnly ? [] : walk(block.children, block.type, depth + 1),
      });
    }
    return out;
  };
  const roots = parsed.data.slice(0, FRAGMENT_LIMITS.maxRoots);
  dropped += fragmentBlocks(parsed.data.slice(FRAGMENT_LIMITS.maxRoots)).length;
  return { blocks: walk(roots, null, 0), dropped };
}

export interface PasteIds {
  /** The new ID of a fragment block, by its source ID. */
  idFor(sourceId: string): string;
  /**
   * Where a mention of a block outside the fragment points after the paste: an ID, or null to
   * turn the mention into plain text (`label`).
   */
  outside(targetId: string): string | null;
  label?(targetId: string): string;
}

export interface PreparedPaste {
  blocks: FragmentBlock[];
  /** Source ID → new ID (provenance, §6.9). */
  idMap: Map<string, string>;
}

/**
 * Gives a fragment its new IDs and points its mentions at them: a mention of a block inside the
 * fragment follows that block's new ID, others go through `outside` (§3.5).
 */
export function preparePaste(blocks: readonly FragmentBlock[], ids: PasteIds): PreparedPaste {
  const idMap = new Map<string, string>();
  for (const block of fragmentBlocks(blocks)) {
    if (!idMap.has(block.id)) idMap.set(block.id, ids.idFor(block.id));
  }
  const retarget = (targetId: string): string | null =>
    idMap.get(targetId) ?? ids.outside(targetId);
  const walk = (list: readonly FragmentBlock[]): FragmentBlock[] =>
    list.map((block) => ({
      id: idMap.get(block.id)!,
      type: block.type,
      props: block.props,
      content: retargetMentions(block.content, retarget, ids.label),
      children: walk(block.children),
    }));
  return { blocks: walk(blocks), idMap };
}

export interface PagesAsMentions {
  blocks: FragmentBlock[];
  /** The pages turned into mentions, by their source IDs, in order. */
  pages: string[];
}

/**
 * Where pages may not go (the Journal, §14.3): every page or database block of a prepared fragment
 * becomes a paragraph holding a mention of the page it was copied from, under the block's new ID.
 * `sources` maps new IDs back to source IDs; mentions of a converted block follow it to its source.
 */
export function pagesAsMentions(
  registry: Registry,
  blocks: readonly FragmentBlock[],
  sources: ReadonlyMap<string, string>,
): PagesAsMentions {
  const converted = new Map<string, string>();
  for (const block of fragmentBlocks(blocks)) {
    if (registry.get(block.type)?.placementOnly) {
      converted.set(block.id, sources.get(block.id) ?? block.id);
    }
  }
  const retarget = (id: string): string => converted.get(id) ?? id;
  const walk = (list: readonly FragmentBlock[]): FragmentBlock[] =>
    list.map((block) => {
      const source = converted.get(block.id);
      if (source !== undefined) {
        return {
          id: block.id,
          type: 'paragraph',
          props: {},
          content: [{ type: 'mention', targetId: source }],
          children: [],
        };
      }
      return {
        ...block,
        content: retargetMentions(block.content, retarget),
        children: walk(block.children),
      };
    });
  return { blocks: walk(blocks), pages: [...converted.values()] };
}

/** Plain random IDs and mentions of outside blocks kept: an ordinary paste or duplicate. */
export const ORDINARY_PASTE: PasteIds = { idFor: () => newId(), outside: (id) => id };

/**
 * Content with every mention retargeted; a mention whose target maps to null becomes text.
 * Works on any content shape (rich text, table grids).
 */
function retargetMentions(
  content: unknown,
  retarget: (id: string) => string | null,
  label?: (id: string) => string,
): unknown {
  if (Array.isArray(content)) {
    return content.map((item) => retargetMentions(item, retarget, label));
  }
  if (content && typeof content === 'object') {
    const record = content as Record<string, unknown>;
    if (record.type === 'mention' && typeof record.targetId === 'string') {
      const target = retarget(record.targetId);
      if (target !== null) return { type: 'mention', targetId: target };
      return { type: 'text', text: label?.(record.targetId) ?? '', styles: {} };
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      out[key] = retargetMentions(value, retarget, label);
    }
    return out;
  }
  return content;
}

/**
 * A stable block ID for migration mode (§3.5): the same source block always gets the same ID, so
 * blocks pasted separately reconnect. A SHA-256 of the source, shaped as a version 8 UUID.
 */
export async function migrationId(
  sourceSystem: string,
  sourceScope: string,
  sourceId: string,
): Promise<string> {
  // Web Crypto and TextEncoder exist in the renderer, the worker and Node (no DOM types here).
  const env = globalThis as unknown as {
    crypto: { subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } };
    TextEncoder: new () => { encode(text: string): Uint8Array };
  };
  const input = new env.TextEncoder().encode(
    `mynote-migration\u0000${sourceSystem}\u0000${sourceScope.toLowerCase()}\u0000${sourceId.toLowerCase()}`,
  );
  const bytes = new Uint8Array(await env.crypto.subtle.digest('SHA-256', input)).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
