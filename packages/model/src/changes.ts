// The change batch the renderer sends and the worker applies (ARCHITECTURE.md §8.3, §8.4).
import { z } from 'zod';
import { idSchema } from './inline';

export type BlockChange =
  | {
      op: 'upsert';
      id: string;
      type: string;
      parentId: string;
      sortKey: string;
      content: unknown;
      props: unknown;
    }
  /** Pages (and later databases) embedded in another page: placement only. */
  | { op: 'place'; id: string; parentId: string; sortKey: string }
  | { op: 'delete'; id: string };

export interface ApplyChangesRequest {
  batchId: string;
  /** The editor's root block: every change must stay inside its subtree. */
  rootId: string;
  changes: BlockChange[];
}

export interface ApplyChangesResult {
  batchId: string;
  /** Rows written to `blocks` (unchanged blocks in the batch are not rewritten). */
  rowsWritten: number;
}

export const MAX_BATCH_CHANGES = 100_000;
const sortKeySchema = z.string().min(1).max(1_024);

/**
 * Shape of a batch, checked in the main process before it reaches the worker. Types, props and
 * content are validated against the registry by the worker.
 */
export const applyChangesRequestSchema = z
  .object({
    batchId: idSchema,
    rootId: idSchema,
    changes: z
      .array(
        z.discriminatedUnion('op', [
          z
            .object({
              op: z.literal('upsert'),
              id: idSchema,
              type: z.string().min(1).max(64),
              parentId: idSchema,
              sortKey: sortKeySchema,
              content: z.unknown(),
              props: z.unknown(),
            })
            .strict(),
          z
            .object({
              op: z.literal('place'),
              id: idSchema,
              parentId: idSchema,
              sortKey: sortKeySchema,
            })
            .strict(),
          z.object({ op: z.literal('delete'), id: idSchema }).strict(),
        ]),
      )
      .max(MAX_BATCH_CHANGES),
  })
  .strict();
