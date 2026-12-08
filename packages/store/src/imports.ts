// Writing an import (ARCHITECTURE.md §6.9, §11.2): every block of one import, its run and its
// origins in one transaction. The importer gives final IDs; the store checks each block against
// the registry exactly as it checks an editor's writes, and refuses the whole import on anything
// invalid, so a failed import leaves nothing behind.
import {
  allowsChild,
  blockTypes,
  checkValueForWrite,
  keysBetween,
  type AnyBlockTypeDefinition,
  type BlockRow,
  type DatabaseProps,
} from '@mynote/model';
import { derivedText } from './blocks';
import { blocks, importOrigins, importRuns } from './schema';
import {
  checkNewParent,
  definitionOf,
  getRow,
  immediate,
  invalid,
  liveChildren,
  MAX_DEPTH,
  parseProps,
  writeLinks,
  type OperationOptions,
  type TreeChange,
} from './tree';
import type { WorkspaceDb } from './workspace';

/** A block to import, with its final ID and its whole subtree (pages and records included). */
export interface ImportBlock {
  id: string;
  type: string;
  props: unknown;
  content: unknown;
  children: ImportBlock[];
  /** The source's creation time, when it has one (§6.8). */
  createdAt?: number | undefined;
}

export interface ImportOrigin {
  sourceSystem: string;
  sourceId: string;
  localId: string;
}

export interface WriteImportInput {
  runId: string;
  /** The importer, e.g. `notion-html`. */
  source: string;
  /** The file or folder name the user chose. */
  name: string;
  /** Where the imported roots go, at the end: the workspace root or a page. */
  parentId: string;
  roots: ImportBlock[];
  origins: ImportOrigin[];
  report: unknown;
}

export interface WriteImportResult {
  runId: string;
  rootIds: string[];
  blocks: number;
  change: TreeChange;
}

/** Writes one import in one transaction. Throws `invalid-change` and writes nothing if any block is invalid. */
export function writeImport(
  db: WorkspaceDb,
  input: WriteImportInput,
  options: OperationOptions = {},
): WriteImportResult {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  return immediate(db, (tx) => {
    const parent = getRow(tx, input.parentId);
    if (!parent || parent.deletedAt !== null) throw invalid('The place to import into is gone.');
    const parentDefinition = definitionOf(registry, parent.type);
    for (const root of input.roots)
      checkNewParent(tx, registry, definitionOf(registry, root.type), parent.id);

    const seen = new Set<string>();
    let count = 0;
    const insert = (
      block: ImportBlock,
      parentId: string,
      parentDef: AnyBlockTypeDefinition,
      parentProps: unknown,
      sortKey: string,
      depth: number,
    ): BlockRow => {
      if (depth > MAX_DEPTH) throw invalid('The import is nested too deeply.');
      const definition = definitionOf(registry, block.type);
      if (definition.type === 'workspace' || !allowsChild(parentDef, definition)) {
        throw invalid(`A ${definition.type} block cannot go inside a ${parentDef.type} block.`);
      }
      if (seen.has(block.id) || getRow(tx, block.id))
        throw invalid('An imported block ID is already in use.');
      seen.add(block.id);
      const props = parseProps(definition, block.props) as Record<string, unknown>;
      let content: unknown = null;
      if (definition.content) {
        const parsed = definition.content.safeParse(block.content);
        if (!parsed.success) throw invalid(`Invalid ${definition.type} content.`);
        content = parsed.data;
      } else if (block.content !== null && block.content !== undefined) {
        throw invalid(`A ${definition.type} block has no content.`);
      }
      // A record's values must fit its database's schema, as for any record write (§6.7).
      if (parentDef.type === 'database' && props.values !== undefined) {
        const schema = parentProps as DatabaseProps;
        const properties = new Map(schema.properties.map((p) => [p.id, p]));
        for (const [propertyId, value] of Object.entries(props.values as Record<string, unknown>)) {
          const property = properties.get(propertyId);
          const checked = property ? checkValueForWrite(property, value) : null;
          if (!checked?.ok || checked.value === null)
            throw invalid('An imported record value does not fit its database.');
        }
      }
      const createdAt =
        block.createdAt !== undefined && Number.isFinite(block.createdAt) ? block.createdAt : now;
      tx.insert(blocks)
        .values({
          id: block.id,
          type: definition.type,
          parentId,
          sortKey,
          content,
          props,
          ...derivedText(definition, props, content),
          createdAt,
          updatedAt: now,
        })
        .run();
      writeLinks(tx, block.id, definition, props, content);
      count++;
      const keys = keysBetween(null, null, block.children.length);
      block.children.forEach((child, i) =>
        insert(child, block.id, definition, props, keys[i]!, depth + 1),
      );
      return { id: block.id, type: definition.type, parentId, sortKey, content, props };
    };

    const last = liveChildren(tx, parent.id).at(-1)?.sortKey ?? null;
    const keys = keysBetween(last, null, input.roots.length);
    const rows = input.roots.map((root, i) =>
      insert(root, parent.id, parentDefinition, parent.props, keys[i]!, 1),
    );

    tx.insert(importRuns)
      .values({
        id: input.runId,
        source: input.source,
        name: input.name,
        report: input.report,
        createdAt: now,
      })
      .run();
    const origins = new Map<string, ImportOrigin>();
    for (const origin of input.origins) {
      if (seen.has(origin.localId))
        origins.set(`${origin.sourceSystem}\u0000${origin.sourceId}`, origin);
    }
    const list = [...origins.values()];
    for (let i = 0; i < list.length; i += 500) {
      tx.insert(importOrigins)
        .values(list.slice(i, i + 500).map((origin) => ({ importRunId: input.runId, ...origin })))
        .run();
    }
    return {
      runId: input.runId,
      rootIds: rows.map((r) => r.id),
      blocks: count,
      change: { rows, removed: [] },
    };
  });
}
