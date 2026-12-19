// Page and workspace root (§6.3, §6.5). A page is an editor's root, and a link block (placement
// only) inside the editor of the block that holds it.
import { z } from 'zod';
import { recordValuesSchema, type RecordValues } from '../database/schema';
import type { BlockTypeDefinition } from '../registry';

/** Narrowest and widest page width, in percent of the view that shows the page. */
export const PAGE_WIDTH_MIN = 30;
export const PAGE_WIDTH_MAX = 100;

/**
 * How a page is laid out in a view (PLAN.md P13.8), the same in a tab and in the side peek.
 * Nothing stored is the default: the reading column (760 px, 1080 px with a database), centred.
 */
export interface PageLayout {
  /** Width in percent of the view, in place of the reading column. */
  width?: number;
  /** Where the column sits; centred when absent. */
  align?: 'left' | 'right';
}

export const pageLayoutSchema = z
  .object({
    width: z.number().int().min(PAGE_WIDTH_MIN).max(PAGE_WIDTH_MAX).optional(),
    align: z.enum(['left', 'right']).optional(),
  })
  .strict()
  .refine((layout) => layout.width !== undefined || layout.align !== undefined, {
    message: 'An empty layout is stored as no layout.',
  }) as z.ZodType<PageLayout>;

/**
 * A page's layout from its props. `fullWidth: true` was written by a development build before
 * layouts had a width; it reads as the whole view.
 */
export function pageLayoutOf(props: unknown): PageLayout {
  const record = (props ?? {}) as { layout?: PageLayout; fullWidth?: unknown };
  if (record.layout) return record.layout;
  return record.fullWidth === true ? { width: PAGE_WIDTH_MAX } : {};
}

export interface PageProps {
  title: string;
  icon?: string;
  /** Hides the page and everything under it from AI tools and their indexes (§6.3, §14.4). */
  aiExcluded?: true;
  /** Layout only (width and alignment): not content, so it never moves "edited". */
  layout?: PageLayout;
  /**
   * Locked against editing (§6.3): its editor is read-only. A guard against accidents, not a
   * permission; set by `pages.update`, it never moves "edited" either.
   */
  locked?: true;
  /** Read as `layout: { width: 100 }` (`pageLayoutOf`); replaced when a layout is set. */
  fullWidth?: true;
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
      layout: pageLayoutSchema.optional(),
      locked: z.literal(true).optional(),
      fullWidth: z.literal(true).optional(),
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
  topics: false,
};
