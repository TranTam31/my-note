// Repairing blocks imported from a Notion export by an earlier version (PLAN.md P11.10), from the
// same export read again. Before inline equations existed, the importer stored them as inline
// code, which cannot be told apart from real code by what is stored; before images had a width,
// it dropped the width Notion wrote. Blocks keep their Notion origin (`import_origins`), so the
// export says, block by block, which code runs were equations and how wide each image was.
// Nothing else is touched, and the repair is one transaction.
import { blockTypes, imageWidth, MAX_EQUATION_LENGTH, type Registry } from '@mynote/model';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { derivedText } from './blocks';
import { blocks, importOrigins } from './schema';
import { CHUNK, immediate, rowColumns, toBlockRow, type Row, type TreeChange } from './tree';
import type { WorkspaceDb } from './workspace';

/** What the export says about one of its blocks. */
export interface NotionBlockFacts {
  /** The block's Notion ID, as `import_origins` keeps it. */
  sourceId: string;
  /** Sources of the inline equations in the block's own text, in order. */
  equations?: string[];
  /** The width Notion shows the image at, in pixels. */
  imageWidth?: number;
}

export interface NotionRepairResult {
  /** Code runs that became inline equations. */
  equations: number;
  /** Images that got their width. */
  images: number;
  /** Blocks changed. */
  blocks: number;
  change: TreeChange;
}

interface TextRun {
  type: 'text';
  text: string;
  styles?: Record<string, unknown>;
}

const isCodeRun = (item: unknown): item is TextRun => {
  const run = item as TextRun;
  return run?.type === 'text' && typeof run.text === 'string' && run.styles?.code === true;
};

/**
 * Content with each code run whose text is one of the block's equations (each used once, in
 * order of appearance) turned into that equation; null when nothing matched.
 */
export function equationsFromCode(
  content: unknown,
  equations: readonly string[],
): { content: unknown[]; count: number } | null {
  if (!Array.isArray(content) || equations.length === 0) return null;
  const left = equations.map((tex) => tex.slice(0, MAX_EQUATION_LENGTH));
  let count = 0;
  const next = content.map((item) => {
    if (!isCodeRun(item)) return item;
    const at = left.findIndex((tex) => tex === item.text || tex.trim() === item.text.trim());
    if (at < 0) return item;
    const [tex] = left.splice(at, 1);
    count += 1;
    return { type: 'equation', expression: tex!.trim() };
  });
  return count > 0 ? { content: next, count } : null;
}

/** Applies what the export says to the blocks imported from it. */
export function repairFromNotionExport(
  db: WorkspaceDb,
  facts: readonly NotionBlockFacts[],
  registry: Registry = blockTypes,
): NotionRepairResult {
  return immediate(db, (tx) => {
    const bySource = new Map(facts.map((f) => [f.sourceId, f]));
    // Every block imported from Notion, by its Notion ID (an export imported twice: both copies).
    const local = new Map<string, NotionBlockFacts>();
    for (const origin of tx
      .select({ sourceId: importOrigins.sourceId, localId: importOrigins.localId })
      .from(importOrigins)
      .where(eq(importOrigins.sourceSystem, 'notion'))
      .all()) {
      const fact = bySource.get(origin.sourceId);
      if (fact) local.set(origin.localId, fact);
    }

    const ids = [...local.keys()];
    const rows: Row[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      rows.push(
        ...tx
          .select(rowColumns)
          .from(blocks)
          .where(and(inArray(blocks.id, ids.slice(i, i + CHUNK)), isNull(blocks.deletedAt)))
          .all(),
      );
    }

    const now = Date.now();
    const changed: Row[] = [];
    let equations = 0;
    let images = 0;
    for (const row of rows) {
      const fact = local.get(row.id)!;
      const definition = registry.get(row.type);
      if (!definition) continue;
      let props = row.props as Record<string, unknown>;
      let content = row.content;
      let sized = 0;
      let found = 0;

      const width = imageWidth(fact.imageWidth);
      if (row.type === 'image' && width !== undefined && props.width === undefined) {
        props = { ...props, width };
        sized = 1;
      }
      const repaired = definition.content ? equationsFromCode(content, fact.equations ?? []) : null;
      if (repaired && definition.content!.safeParse(repaired.content).success) {
        content = repaired.content;
        found = repaired.count;
      }
      if (sized + found === 0 || !definition.props.safeParse(props).success) continue;
      images += sized;
      equations += found;

      const { text, searchText } = derivedText(definition, props, content);
      tx.update(blocks)
        .set({ props, content, text, searchText, updatedAt: now })
        .where(eq(blocks.id, row.id))
        .run();
      changed.push({ ...row, props, content });
    }
    return {
      equations,
      images,
      blocks: changed.length,
      change: { rows: changed.map(toBlockRow), removed: [] },
    };
  });
}
