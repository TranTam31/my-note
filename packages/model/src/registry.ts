// Model half of every block type (ARCHITECTURE.md §7.2). The worker validates and indexes writes
// with it; the renderer converts between rows and editor blocks with it.
import { z } from 'zod';
import { decodeTopicsProp, encodeTopicsProp, topicsPropSchema } from './topics';

/**
 * What may sit under a block: ordinary blocks; pages too; pages only (the workspace root);
 * database records (pages); columns only (a column list); Journal weeks only (the Journal); terms
 * only (the vocabulary); or nothing. A type with `onlyIn` sits only under the parents it names,
 * whatever they contain.
 */
export type Containment =
  'blocks' | 'pages-and-blocks' | 'pages' | 'records' | 'columns' | 'weeks' | 'terms' | 'none';

export interface BlockData<P, C> {
  props: P;
  content: C | null;
}

/**
 * A block as BlockNote reports it, reduced to what the codecs read. Kept structural so this
 * package does not depend on BlockNote.
 */
export interface EditorBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content: unknown;
  children: EditorBlock[];
}

export interface BlockTypeDefinition<P = unknown, C = unknown> {
  /** Stored in `blocks.type`. */
  type: string;
  /** Format version of `props` and `content`; bumped with an upgrade function when they change. */
  version: number;
  props: z.ZodType<P>;
  /** Null: the block has no inline content and `content` is always null. */
  content: z.ZodType<C> | null;
  /** Props whose change bumps `updated_at` (§6.8). Other props are UI state or settings. */
  contentProps: readonly (keyof P & string)[];
  text(block: BlockData<P, C>): string;
  /**
   * Words search finds the block by besides its text (a term's meaning, §14.6): kept in
   * `search_text` after the text, never shown in snippets.
   */
  searchTerms?(block: BlockData<P, C>): string[];
  links(block: BlockData<P, C>): string[];
  markdown(block: BlockData<P, C>, children: string): string;
  canContain: Containment;
  /** Types this block may not hold although `canContain` would allow them (a column list in a column). */
  refusesChildren?: readonly string[];
  /** The only parent types this block may sit under (a column: a column list). */
  onlyIn?: readonly string[];
  /** False for pages and databases: their children load with their own editor, not their parent's. */
  loadChildrenWithParent: boolean;
  /**
   * Never loaded into an editor, not even as a leaf: the vocabulary inside the study page (§14.6).
   * An editor rooted at its parent neither sees nor writes it.
   */
  hiddenFromEditors?: true;
  /** Page-like: has its own body, appears in the sidebar and the trash. */
  isPage?: boolean;
  /** Saved from a hosting editor as placement only (§8.3): title, icon and schema have their own operations. */
  placementOnly?: boolean;
  /** Editor half, when the type is edited inside BlockNote. */
  editor?: EditorCodec<P, C>;
  /**
   * False for types that never carry topics: the workspace root and the Journal (whose own
   * `topics` prop is the topic tree). Every other type accepts the optional `topics` prop, added
   * by `defineRegistry` (§14.3).
   */
  topics?: false;
}

/** Converts between a stored row and a BlockNote block of one type. */
export interface EditorCodec<P, C> {
  /** BlockNote block type name. */
  editorType: string;
  /** For editor types shared by several stored types (heading vs toggle heading). */
  matches?(block: EditorBlock): boolean;
  /**
   * Editor block → stored data. `previous` is the block's last stored content, when known, so
   * IDs that BlockNote does not keep (table rows, columns and cells) survive a save.
   */
  encode(block: EditorBlock, previous: C | null): BlockData<P, C>;
  /** Stored data → editor `props` and `content` (children are added by the caller). */
  decode(block: BlockData<P, C>): { props: Record<string, unknown>; content: unknown };
}

// The registry stores definitions with their own prop and content types, which do not unify.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyBlockTypeDefinition = BlockTypeDefinition<any, any>;

export interface Registry {
  readonly definitions: readonly AnyBlockTypeDefinition[];
  get(type: string): AnyBlockTypeDefinition | undefined;
  /** The stored type for an editor block, or undefined when MyNote cannot save that type. */
  forEditorBlock(block: EditorBlock): AnyBlockTypeDefinition | undefined;
  /** Stored types whose children are loaded with their own editor (§8.1). */
  readonly separateBodyTypes: readonly string[];
  /** Stored types never loaded into an editor (`hiddenFromEditors`). */
  readonly hiddenTypes: readonly string[];
}

export function defineRegistry(given: readonly AnyBlockTypeDefinition[]): Registry {
  const definitions = given.map(withTopics);
  const byType = new Map<string, AnyBlockTypeDefinition>();
  for (const definition of definitions) {
    if (byType.has(definition.type)) throw new Error(`Duplicate block type ${definition.type}.`);
    byType.set(definition.type, definition);
  }
  const byEditorType = new Map<string, AnyBlockTypeDefinition[]>();
  for (const definition of definitions) {
    if (!definition.editor) continue;
    const list = byEditorType.get(definition.editor.editorType) ?? [];
    list.push(definition);
    byEditorType.set(definition.editor.editorType, list);
  }
  return {
    definitions,
    get: (type) => byType.get(type),
    forEditorBlock: (block) =>
      byEditorType.get(block.type)?.find((d) => d.editor?.matches?.(block) ?? true),
    separateBodyTypes: definitions.filter((d) => !d.loadChildrenWithParent).map((d) => d.type),
    hiddenTypes: definitions.filter((d) => d.hiddenFromEditors).map((d) => d.type),
  };
}

/** Whether a parent of type `parent` may hold a child of type `child` (§6.5, §7.2). */
export function allowsChild(
  parent: AnyBlockTypeDefinition,
  child: AnyBlockTypeDefinition,
): boolean {
  if (child.onlyIn && !child.onlyIn.includes(parent.type)) return false;
  if (parent.refusesChildren?.includes(child.type)) return false;
  if (parent.canContain === 'none') return false;
  // Named by the child: a column in a column list, the Journal under the root, a day in a week.
  if (child.onlyIn) return true;
  switch (parent.canContain) {
    case 'columns':
      return child.type === 'column';
    case 'weeks':
      return child.type === 'journalWeek';
    case 'terms':
      return child.type === 'term';
    case 'blocks':
      return !child.isPage && child.type !== 'workspace';
    case 'pages-and-blocks':
      return child.type !== 'workspace';
    case 'pages':
    case 'records':
      return child.isPage === true;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A type's props schema that also accepts `topics` (§14.3): the topic IDs are checked on their
 * own, the rest by the type's schema, so no type declares the prop itself.
 */
function propsWithTopics<P>(schema: z.ZodType<P>): z.ZodType<P> {
  return z.unknown().transform((value, context) => {
    const report = (issues: readonly z.core.$ZodIssue[]) => {
      for (const issue of issues) {
        context.addIssue({ code: 'custom', message: issue.message, path: [...issue.path] });
      }
      return z.NEVER;
    };
    if (!isRecord(value) || value.topics === undefined) {
      const parsed = schema.safeParse(value);
      return parsed.success ? parsed.data : report(parsed.error.issues);
    }
    const { topics, ...rest } = value;
    const parsedTopics = topicsPropSchema.safeParse(topics);
    if (!parsedTopics.success) {
      return report(parsedTopics.error.issues.map((i) => ({ ...i, path: ['topics', ...i.path] })));
    }
    const parsed = schema.safeParse(rest);
    if (!parsed.success) return report(parsed.error.issues);
    return { ...(parsed.data as object), topics: parsedTopics.data } as P;
  }) as unknown as z.ZodType<P>;
}

/**
 * The definition with the `topics` prop: in its schema, and through its editor codec as a string
 * prop (`topics`, IDs joined by spaces). Pages and databases are placement only in a hosting
 * editor: their topics are set by a page operation, so their codecs are left alone.
 */
function withTopics(definition: AnyBlockTypeDefinition): AnyBlockTypeDefinition {
  if (definition.topics === false) return definition;
  const codec = definition.editor;
  return {
    ...definition,
    props: propsWithTopics(definition.props),
    ...(codec && !definition.placementOnly
      ? {
          editor: {
            ...codec,
            encode: (block, previous) => {
              const data = codec.encode(block, previous);
              const topics = decodeTopicsProp(block.props.topics);
              return topics.length > 0
                ? { ...data, props: { ...(data.props as object), topics } }
                : data;
            },
            // None stored: the editor's default (an empty string) stands.
            decode: (data) => {
              const decoded = codec.decode(data);
              const topics = (data.props as { topics?: string[] } | null)?.topics ?? [];
              if (topics.length === 0) return decoded;
              return { ...decoded, props: { ...decoded.props, topics: encodeTopicsProp(topics) } };
            },
          } satisfies EditorCodec<unknown, unknown>,
        }
      : {}),
  };
}
