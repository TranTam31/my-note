// The Journal's structure (PLAN.md P14.2, ARCHITECTURE.md §14.3): one `journal` per workspace,
// under the root; `journalWeek` blocks in it, each edited in one editor rooted at the week; seven
// `journalDay` blocks in each week. The writing itself is ordinary blocks. Months and years are
// not stored. No page or database sits anywhere under the Journal: the store checks the whole
// path (`onlyIn` and `refusesChildren` see only the parent), these definitions the direct child.
import { z } from 'zod';
import { dayLabel, isIsoDate, isWeekStart, weekdayLabel, weekLabel } from '../journal/dates';
import type { BlockTypeDefinition } from '../registry';
import { topicTreeSchema, type Topic } from '../topics';

export interface JournalProps {
  /** The topic tree (§14.3), siblings in order; absent until the first topic. */
  topics?: Topic[];
}

export interface JournalWeekProps {
  /** The week's Monday, unique in the Journal. */
  weekStart: string;
  /** The user's own name for the week, shown beside the computed heading. */
  title?: string;
}

export interface JournalDayProps {
  /** The day, inside its week and unique in it. */
  date: string;
}

/** Types refused anywhere under the Journal (§14.3). */
export const JOURNAL_REFUSED_TYPES: readonly string[] = ['page', 'database'];

export const journal: BlockTypeDefinition<JournalProps, null> = {
  type: 'journal',
  version: 1,
  props: z.object({ topics: topicTreeSchema.optional() }).strict() as z.ZodType<JournalProps>,
  content: null,
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: (_block, children) => (children ? `# Journal\n\n${children}` : '# Journal'),
  canContain: 'weeks',
  onlyIn: ['workspace'],
  // Its `topics` prop is the tree itself, not an assignment.
  topics: false,
  // Never opened in an editor: the Journal view loads its weeks one by one.
  loadChildrenWithParent: false,
};

export const journalWeek: BlockTypeDefinition<JournalWeekProps, null> = {
  type: 'journalWeek',
  version: 1,
  props: z
    .object({
      weekStart: z.string().refine(isWeekStart, 'A week starts on a Monday.'),
      title: z.string().min(1).max(500).optional(),
    })
    .strict() as z.ZodType<JournalWeekProps>,
  content: null,
  contentProps: ['title'],
  text: ({ props }) => props.title ?? '',
  links: () => [],
  markdown: ({ props }, children) => {
    const heading = `## ${weekLabel(props.weekStart)}${props.title ? ` — ${props.title}` : ''}`;
    return children ? `${heading}\n\n${children}` : heading;
  },
  canContain: 'blocks',
  refusesChildren: JOURNAL_REFUSED_TYPES,
  onlyIn: ['journal'],
  // A week is an editor's root (§8.1), never a block inside another editor.
  loadChildrenWithParent: false,
};

export const journalDay: BlockTypeDefinition<JournalDayProps, null> = {
  type: 'journalDay',
  version: 1,
  props: z
    .object({ date: z.string().refine(isIsoDate, 'Not a calendar date.') })
    .strict() as z.ZodType<JournalDayProps>,
  content: null,
  // The date is fixed when the week is set up; nothing in a day's own row is edited.
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: ({ props }, children) => {
    const heading = `### ${weekdayLabel(props.date)} ${dayLabel(props.date)}`;
    return children ? `${heading}\n\n${children}` : heading;
  },
  canContain: 'blocks',
  refusesChildren: JOURNAL_REFUSED_TYPES,
  onlyIn: ['journalWeek'],
  loadChildrenWithParent: true,
  editor: {
    editorType: 'journalDay',
    encode: (block) => ({ props: { date: String(block.props.date) }, content: null }),
    decode: ({ props }) => ({ props: { date: props.date }, content: undefined }),
  },
};
