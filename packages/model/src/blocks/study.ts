// The English study area's structure (PLAN.md P15.4, ARCHITECTURE.md §14.6): one `study` block
// under the workspace root, shown and edited like a page; one `vocabulary` in it, never shown in
// an editor or the page tree; `term` blocks in the vocabulary, one per collected phrase, whose
// children are the term's free note. Pages and databases sit in the study like anywhere else, but
// never under a term: the store checks the whole path (`refusesChildren` sees only the parent).
import { z } from 'zod';
import type { BlockTypeDefinition } from '../registry';
import {
  TERM_CONTEXTS_MAX,
  TERM_MEANING_MAX,
  TERM_PHRASE_MAX,
  TERM_SENTENCE_MAX,
  termKey,
} from '../study';
import { pageLayoutSchema, type PageLayout } from './page';

export interface StudyProps {
  /** "English" when set up; renameable. */
  title: string;
  icon?: string;
  layout?: PageLayout;
  fullWidth?: true;
}

/** Where a phrase was met: a snapshot of its sentence, so later edits never change it. */
export interface TermContext {
  sentence: string;
  /** The phrase's offsets in `sentence` (UTF-16 code units, end exclusive). */
  start: number;
  end: number;
  blockId: string;
  pageId: string;
  /** When it was collected (ms since the epoch). */
  at: number;
}

export type TermStatus = 'new' | 'learning' | 'known';

export interface TermProps {
  /** The phrase as first collected: the term's title. */
  phrase: string;
  /** `termKey(phrase)`, unique among the vocabulary's live terms. */
  key: string;
  /** One short line, usually the Vietnamese meaning. */
  meaning?: string;
  /** `new` is the default and is not stored. */
  status?: Exclude<TermStatus, 'new'>;
  /** Oldest first; at most one per block. */
  contexts: TermContext[];
}

/** Types refused anywhere under a term (§14.6): its note holds ordinary blocks only. */
export const TERM_REFUSED_TYPES: readonly string[] = ['page', 'database'];

/** Types that make up the study area: set up by the store, never moved, duplicated or trashed. */
export const STUDY_STRUCTURE_TYPES: readonly string[] = ['study', 'vocabulary'];

export const study: BlockTypeDefinition<StudyProps, null> = {
  type: 'study',
  version: 1,
  props: z
    .object({
      title: z.string().max(10_000),
      icon: z.string().min(1).max(64).optional(),
      layout: pageLayoutSchema.optional(),
      fullWidth: z.literal(true).optional(),
    })
    .strict() as z.ZodType<StudyProps>,
  content: null,
  contentProps: ['title', 'icon'],
  text: ({ props }) => props.title,
  links: () => [],
  markdown: ({ props }, children) => {
    const title = `# ${props.icon ? `${props.icon} ` : ''}${props.title || 'English'}`;
    return children ? `${title}\n\n${children}` : title;
  },
  canContain: 'pages-and-blocks',
  onlyIn: ['workspace'],
  // An editor's root (§8.1), opened like a page; never inside another editor, so no codec.
  loadChildrenWithParent: false,
  isPage: true,
};

export const vocabulary: BlockTypeDefinition<Record<string, never>, null> = {
  type: 'vocabulary',
  version: 1,
  props: z.object({}).strict() as z.ZodType<Record<string, never>>,
  content: null,
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: (_block, children) => (children ? `## Vocabulary\n\n${children}` : '## Vocabulary'),
  canContain: 'terms',
  onlyIn: ['study'],
  loadChildrenWithParent: false,
  // Not in the study page's editor: its terms are shown by their own views.
  hiddenFromEditors: true,
  topics: false,
};

const termContextSchema = z
  .object({
    sentence: z.string().min(1).max(TERM_SENTENCE_MAX),
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    blockId: z.string().min(1).max(100),
    pageId: z.string().min(1).max(100),
    at: z.number().int().min(0),
  })
  .strict()
  .refine((c) => c.start < c.end && c.end <= c.sentence.length, {
    message: 'The phrase lies outside its sentence.',
  });

export const term: BlockTypeDefinition<TermProps, null> = {
  type: 'term',
  version: 1,
  props: z
    .object({
      phrase: z.string().min(1).max(TERM_PHRASE_MAX),
      key: z.string().min(1).max(TERM_PHRASE_MAX),
      meaning: z
        .string()
        .min(1)
        .max(TERM_MEANING_MAX)
        .refine((m) => !/[\r\n]/.test(m), 'A meaning is one line.')
        .optional(),
      status: z.enum(['learning', 'known']).optional(),
      contexts: z.array(termContextSchema).max(TERM_CONTEXTS_MAX),
    })
    .strict()
    .refine((p) => p.key === termKey(p.phrase), {
      message: 'The key does not match the phrase.',
      path: ['key'],
    })
    .refine((p) => new Set(p.contexts.map((c) => c.blockId)).size === p.contexts.length, {
      message: 'A block appears twice among the contexts.',
      path: ['contexts'],
    }) as z.ZodType<TermProps>,
  content: null,
  // Contexts and status are kept apart from the phrase and its meaning: collecting a phrase again
  // or marking it known does not make it "edited".
  contentProps: ['phrase', 'meaning'],
  text: ({ props }) => props.phrase,
  searchTerms: ({ props }) => (props.meaning ? [props.meaning] : []),
  links: () => [],
  markdown: ({ props }, children) => {
    const line = `**${props.phrase}**${props.meaning ? ` — ${props.meaning}` : ''}`;
    return children ? `${line}\n\n${children}` : line;
  },
  canContain: 'blocks',
  refusesChildren: TERM_REFUSED_TYPES,
  onlyIn: ['vocabulary'],
  // An editor's root for its note (P15.6), never a block inside another editor.
  loadChildrenWithParent: false,
  topics: false,
};
