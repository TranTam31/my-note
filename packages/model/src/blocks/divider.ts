// A horizontal rule (PLAN.md P11.2), BlockNote's own divider: no props, no content, no children.
import { z } from 'zod';
import type { BlockTypeDefinition } from '../registry';

export type DividerProps = Record<string, never>;

export const divider: BlockTypeDefinition<DividerProps, null> = {
  type: 'divider',
  version: 1,
  props: z.object({}).strict() as unknown as z.ZodType<DividerProps>,
  content: null,
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: () => '---',
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'divider',
    encode: () => ({ props: {}, content: null }),
    decode: () => ({ props: {}, content: undefined }),
  },
};
