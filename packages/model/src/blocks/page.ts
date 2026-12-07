// Page and workspace root (§6.3, §6.5). The page's editor half comes in P3; until then a page is
// only ever an editor's root, never a block inside one.
import { z } from 'zod';
import type { BlockTypeDefinition } from '../registry';

export interface PageProps {
  title: string;
  icon?: string;
  /** Hides the page and everything under it from AI tools and their indexes (§6.3, §14.4). */
  aiExcluded?: true;
}

export const page: BlockTypeDefinition<PageProps, null> = {
  type: 'page',
  version: 1,
  props: z
    .object({
      title: z.string().max(10_000),
      icon: z.string().min(1).max(64).optional(),
      aiExcluded: z.literal(true).optional(),
    })
    .strict() as z.ZodType<PageProps>,
  content: null,
  contentProps: ['title', 'icon'],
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
