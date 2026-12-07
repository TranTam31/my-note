// Page and workspace root (§6.3, §6.5). A page is an editor's root, and a link block (placement
// only) inside the editor of the block that holds it.
import { z } from 'zod';
import { recordValuesSchema, type RecordValues } from '../database/schema';
import type { BlockTypeDefinition } from '../registry';

export interface PageProps {
  title: string;
  icon?: string;
  /** Hides the page and everything under it from AI tools and their indexes (§6.3, §14.4). */
  aiExcluded?: true;
  /** A database record's values, by property ID (§6.7). Checked against the schema on write. */
  values?: RecordValues;
}

export const page: BlockTypeDefinition<PageProps, null> = {
  type: 'page',
  version: 1,
  props: z
    .object({
      title: z.string().max(10_000),
      icon: z.string().min(1).max(64).optional(),
      aiExcluded: z.literal(true).optional(),
      values: recordValuesSchema.optional(),
    })
    .strict() as z.ZodType<PageProps>,
  content: null,
  contentProps: ['title', 'icon', 'values'],
  text: ({ props }) => props.title,
  links: () => [],
  markdown: ({ props }, children) => {
    const title = `# ${props.icon ? `${props.icon} ` : ''}${props.title || 'Untitled'}`;
    return children ? `${title}\n\n${children}` : title;
  },
  canContain: 'pages-and-blocks',
  loadChildrenWithParent: false,
  isPage: true,
  placementOnly: true,
  // Inside a hosting editor a page is a link with no props (§7.3): its title and icon come from
  // the store, so the host can never write a stale title. Only its placement is saved.
  editor: {
    editorType: 'page',
    encode: () => ({ props: { title: '' }, content: null }),
    decode: () => ({ props: {}, content: undefined }),
  },
};

export const workspace: BlockTypeDefinition<Record<string, never>, null> = {
  type: 'workspace',
  version: 1,
  props: z.object({}).strict() as z.ZodType<Record<string, never>>,
  content: null,
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: (_block, children) => children,
  canContain: 'pages',
  loadChildrenWithParent: false,
};
