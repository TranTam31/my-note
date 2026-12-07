// Read-only stand-in for imported content of a type MyNote cannot edit yet (§2.3, §7.4). It keeps
// the source data so a later version can convert it; its children are preserved as ordinary blocks.
import { z } from 'zod';
import type { BlockTypeDefinition } from '../registry';

export interface FallbackProps {
  /** Where it came from, e.g. `notion`. */
  sourceSystem: string;
  /** The source's own type name, e.g. `callout`. */
  sourceType: string;
  /** Readable text of the source block, shown in the box and used for search. */
  text: string;
  /** The source record as received (sanitized by the importer), at most 256 KiB as JSON. */
  source?: unknown;
}

const MAX_SOURCE_BYTES = 256 * 1024;

const propsSchema = z
  .object({
    sourceSystem: z.string().min(1).max(100),
    sourceType: z.string().min(1).max(200),
    text: z.string().max(100_000),
    source: z
      .unknown()
      .refine((value) => value === undefined || JSON.stringify(value).length <= MAX_SOURCE_BYTES, {
        message: 'The source record is too large.',
      })
      .optional(),
  })
  .strict() as z.ZodType<FallbackProps>;

export const fallback: BlockTypeDefinition<FallbackProps, null> = {
  type: 'fallback',
  version: 1,
  props: propsSchema,
  content: null,
  contentProps: ['sourceSystem', 'sourceType', 'text', 'source'],
  text: ({ props }) => props.text,
  links: () => [],
  markdown: ({ props }, children) => {
    const line = `> ${props.text || `(${props.sourceType} from ${props.sourceSystem})`}`;
    return children ? `${line}\n\n${children}` : line;
  },
  canContain: 'blocks',
  loadChildrenWithParent: true,
  // BlockNote props hold primitives only: the source record travels as a JSON string.
  editor: {
    editorType: 'fallback',
    encode: (block) => {
      const raw = block.props.source;
      let source: unknown;
      if (typeof raw === 'string' && raw !== '') {
        try {
          source = JSON.parse(raw) as unknown;
        } catch {
          source = undefined;
        }
      }
      return {
        props: {
          sourceSystem: String(block.props.sourceSystem ?? 'unknown'),
          sourceType: String(block.props.sourceType ?? 'unknown'),
          text: String(block.props.text ?? ''),
          ...(source === undefined ? {} : { source }),
        },
        content: null,
      };
    },
    decode: ({ props }) => ({
      props: {
        sourceSystem: props.sourceSystem,
        sourceType: props.sourceType,
        text: props.text,
        source: props.source === undefined ? '' : JSON.stringify(props.source),
      },
      content: undefined,
    }),
  },
};
