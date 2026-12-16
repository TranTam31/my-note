// Topics (PLAN.md P14.6, ARCHITECTURE.md §14.3): a tree defined once, on the Journal, and assigned
// to blocks and pages anywhere through an optional `topics` prop that every block type accepts.
// Pure functions: the store applies them in its transactions, the renderer shows their results.
import { z } from 'zod';
import { idSchema } from './inline';
import { foldAccents } from './search';

/** The tag colours of the design (`design/journal.html`): eight, in the swatches' order. */
export const TOPIC_COLORS = [
  'gray',
  'blue',
  'green',
  'amber',
  'orange',
  'red',
  'pink',
  'purple',
] as const;
export type TopicColor = (typeof TOPIC_COLORS)[number];

export const MAX_TOPICS = 2_000;
export const MAX_TOPIC_NAME = 100;
/** Topics one block or page may carry. */
export const MAX_TOPICS_PER_BLOCK = 50;
/** Deepest nesting of the tree (Music › Piano › Technique is three). */
export const MAX_TOPIC_DEPTH = 10;

export interface Topic {
  id: string;
  name: string;
  color: TopicColor;
  /** The topic above it; absent at the top level. */
  parentId?: string;
}

/** A refused change to the tree, in words the user can be shown. */
export class TopicTreeError extends Error {
  override name = 'TopicTreeError';
}

/** Spaces collapsed and trimmed: names are compared and stored this way. */
export function cleanTopicName(name: string): string {
  return name.replace(/\s+/g, ' ').trim();
}

const topicSchema = z
  .object({
    id: idSchema,
    name: z
      .string()
      .min(1)
      .max(MAX_TOPIC_NAME)
      .refine((name) => cleanTopicName(name) === name, 'Names are stored trimmed.'),
    color: z.enum(TOPIC_COLORS),
    parentId: idSchema.optional(),
  })
  .strict();

/**
 * The tree as the Journal stores it: siblings in array order. Every rule of `topicTreeProblem`
 * holds, so a stored tree is always a tree.
 */
export const topicTreeSchema = z
  .array(topicSchema)
  .max(MAX_TOPICS)
  .superRefine((topics, context) => {
    const problem = topicTreeProblem(topics as Topic[]);
    if (problem) context.addIssue({ code: 'custom', message: problem });
  }) as unknown as z.ZodType<Topic[]>;

/** The assignment prop: topic IDs, each once. Stored only when there is at least one. */
export const topicsPropSchema = z
  .array(idSchema)
  .min(1)
  .max(MAX_TOPICS_PER_BLOCK)
  .refine((ids) => new Set(ids).size === ids.length, 'A topic is listed once.');

/** Why a list is not a valid tree, or null: unique IDs, known parents, no cycle, sibling names. */
export function topicTreeProblem(topics: readonly Topic[]): string | null {
  const byId = new Map<string, Topic>();
  for (const topic of topics) {
    if (byId.has(topic.id)) return `The topic ${topic.id} is defined twice.`;
    byId.set(topic.id, topic);
  }
  const names = new Set<string>();
  for (const topic of topics) {
    if (topic.parentId !== undefined && !byId.has(topic.parentId)) {
      return `The topic above “${topic.name}” does not exist.`;
    }
    const key = `${topic.parentId ?? ''}/${nameKey(topic.name)}`;
    if (names.has(key)) return `There is already a topic “${topic.name}” there.`;
    names.add(key);
    let depth = 0;
    for (
      let current = topic.parentId;
      current !== undefined;
      current = byId.get(current)?.parentId
    ) {
      if (current === topic.id) return `“${topic.name}” would sit inside itself.`;
      depth += 1;
      if (depth >= MAX_TOPIC_DEPTH) return `Topics nest at most ${MAX_TOPIC_DEPTH} levels deep.`;
    }
  }
  return null;
}

function nameKey(name: string): string {
  return foldAccents(cleanTopicName(name)).toLowerCase();
}

/** The topic IDs a block's props assign, in their order; none for anything else. */
export function topicsOf(props: unknown): string[] {
  const topics = (props as { topics?: unknown } | null | undefined)?.topics;
  if (!Array.isArray(topics)) return [];
  return topics.filter((id): id is string => typeof id === 'string');
}

/** The topics stored on the Journal's props; none when it has no tree yet. */
export function topicTreeOf(journalProps: unknown): Topic[] {
  const parsed = topicTreeSchema.safeParse(
    (journalProps as { topics?: unknown } | null | undefined)?.topics ?? [],
  );
  return parsed.success ? parsed.data : [];
}

/**
 * The editor prop: BlockNote props are strings, so the IDs are joined with spaces (an empty
 * string is none).
 */
export function encodeTopicsProp(ids: readonly string[]): string {
  return ids.join(' ');
}

export function decodeTopicsProp(value: unknown): string[] {
  if (typeof value !== 'string' || value.trim() === '') return [];
  const ids = value.split(/\s+/).filter((id) => idSchema.safeParse(id).success);
  return [...new Set(ids)].slice(0, MAX_TOPICS_PER_BLOCK);
}

/** The topics directly under `parentId` (the top level when undefined), in order. */
export function childTopics(topics: readonly Topic[], parentId?: string): Topic[] {
  return topics.filter((topic) => topic.parentId === parentId);
}

/** A topic and every topic below it, the topic first. */
export function topicWithDescendants(topics: readonly Topic[], id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (out.includes(current)) continue;
    out.push(current);
    for (const child of childTopics(topics, current).reverse()) stack.push(child.id);
  }
  return out;
}

/** The topics from the top level down to `id` (empty when unknown). */
export function topicPath(topics: readonly Topic[], id: string): Topic[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const path: Topic[] = [];
  for (let current = byId.get(id); current; current = byId.get(current.parentId ?? '')) {
    if (path.includes(current)) break;
    path.unshift(current);
  }
  return path;
}

/** "Music › Piano › Technique". */
export function topicLabel(topics: readonly Topic[], id: string): string {
  return topicPath(topics, id)
    .map((t) => t.name)
    .join(' › ');
}

export interface TopicEntry {
  topic: Topic;
  depth: number;
}

/** Every topic in reading order (each followed by its sub-topics), with its depth. */
export function topicOutline(topics: readonly Topic[]): TopicEntry[] {
  const out: TopicEntry[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    for (const topic of childTopics(topics, parentId)) {
      out.push({ topic, depth });
      walk(topic.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

export interface TopicMatch {
  topic: Topic;
  /** The names above it, top first. */
  path: string[];
}

/**
 * Topics whose name or path holds every word of `query` (case and accents ignored), in outline
 * order; names that start with the query first. An empty query lists them all.
 */
export function matchTopics(topics: readonly Topic[], query: string): TopicMatch[] {
  const words = nameKey(query).split(' ').filter(Boolean);
  const scored: { match: TopicMatch; score: number; order: number }[] = [];
  topicOutline(topics).forEach(({ topic }, order) => {
    const path = topicPath(topics, topic.id).map((t) => t.name);
    const own = nameKey(topic.name);
    const whole = nameKey(path.join(' '));
    if (!words.every((word) => whole.includes(word))) return;
    const score =
      words.length === 0 || own.startsWith(words.join(' ')) ? 0 : own.includes(words[0]!) ? 1 : 2;
    scored.push({ match: { topic, path: path.slice(0, -1) }, score, order });
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).map((s) => s.match);
}

/** A topic with exactly this name (case and accents ignored) at that level, if any. */
export function findTopicByName(
  topics: readonly Topic[],
  name: string,
  parentId?: string,
): Topic | undefined {
  const key = nameKey(name);
  return childTopics(topics, parentId).find((t) => nameKey(t.name) === key);
}

function checked(topics: Topic[]): Topic[] {
  const problem = topicTreeProblem(topics);
  if (problem) throw new TopicTreeError(problem);
  if (topics.length > MAX_TOPICS) throw new TopicTreeError(`At most ${MAX_TOPICS} topics.`);
  return topics;
}

function requireTopic(topics: readonly Topic[], id: string): Topic {
  const topic = topics.find((t) => t.id === id);
  if (!topic) throw new TopicTreeError('This topic does not exist any more.');
  return topic;
}

function validName(name: string): string {
  const clean = cleanTopicName(name);
  if (!clean) throw new TopicTreeError('A topic needs a name.');
  if (clean.length > MAX_TOPIC_NAME) {
    throw new TopicTreeError(`A topic name is at most ${MAX_TOPIC_NAME} characters.`);
  }
  return clean;
}

/** Where a topic goes among its new siblings: before one of them, or at the end. */
function placed(topics: Topic[], topic: Topic, beforeId: string | undefined): Topic[] {
  const without = topics.filter((t) => t.id !== topic.id);
  if (beforeId !== undefined) {
    const before = without.find((t) => t.id === beforeId);
    if (!before || before.parentId !== topic.parentId) {
      throw new TopicTreeError('The topic to place it before is not at that level.');
    }
    const index = without.indexOf(before);
    return [...without.slice(0, index), topic, ...without.slice(index)];
  }
  // At the end of its siblings: after the last of them, else at the end of the list.
  const siblings = childTopics(without, topic.parentId);
  const last = siblings.at(-1);
  if (!last) return [...without, topic];
  const index = without.indexOf(last);
  return [...without.slice(0, index + 1), topic, ...without.slice(index + 1)];
}

export interface NewTopic {
  id: string;
  name: string;
  color?: TopicColor;
  parentId?: string | undefined;
}

/** Adds a topic at the end of its level; a sub-topic takes its parent's colour unless given one. */
export function addTopic(topics: readonly Topic[], input: NewTopic): Topic[] {
  if (topics.some((t) => t.id === input.id)) throw new TopicTreeError('This topic exists already.');
  const parent = input.parentId === undefined ? undefined : requireTopic(topics, input.parentId);
  const topic: Topic = {
    id: input.id,
    name: validName(input.name),
    color: input.color ?? parent?.color ?? 'gray',
    ...(parent ? { parentId: parent.id } : {}),
  };
  return checked(placed([...topics], topic, undefined));
}

/** Renames or recolours a topic; nothing else in the workspace changes. */
export function updateTopic(
  topics: readonly Topic[],
  id: string,
  change: { name?: string | undefined; color?: TopicColor | undefined },
): Topic[] {
  requireTopic(topics, id);
  return checked(
    topics.map((t) =>
      t.id === id
        ? {
            ...t,
            ...(change.name !== undefined ? { name: validName(change.name) } : {}),
            ...(change.color !== undefined ? { color: change.color } : {}),
          }
        : t,
    ),
  );
}

/**
 * Moves a topic, with its sub-topics, under another (or to the top level with `parentId`
 * undefined), before a sibling there or at the end. Refuses a move inside itself.
 */
export function moveTopic(
  topics: readonly Topic[],
  id: string,
  to: { parentId?: string | undefined; before?: string | undefined },
): Topic[] {
  const topic = requireTopic(topics, id);
  if (to.parentId !== undefined) {
    requireTopic(topics, to.parentId);
    if (topicWithDescendants(topics, id).includes(to.parentId)) {
      throw new TopicTreeError(`“${topic.name}” cannot go inside itself.`);
    }
  }
  const { parentId: _old, ...rest } = topic;
  const moved: Topic = { ...rest, ...(to.parentId !== undefined ? { parentId: to.parentId } : {}) };
  if (to.before === id) return [...topics];
  return checked(placed([...topics], moved, to.before));
}

/**
 * Deletes a topic. Its sub-topics move up a level (`lift`, in its place) or go with it (`delete`).
 * Blocks keep the IDs they carry; readers ignore IDs the tree no longer defines.
 */
export function deleteTopic(
  topics: readonly Topic[],
  id: string,
  children: 'lift' | 'delete',
): { topics: Topic[]; removed: string[] } {
  const topic = requireTopic(topics, id);
  if (children === 'delete') {
    const removed = topicWithDescendants(topics, id);
    return { topics: topics.filter((t) => !removed.includes(t.id)), removed };
  }
  const lifted = topics
    .filter((t) => t.parentId === id)
    .map((t): Topic => {
      const { parentId: _old, ...rest } = t;
      return topic.parentId !== undefined ? { ...rest, parentId: topic.parentId } : rest;
    });
  // The lifted ones take the deleted topic's place among its siblings.
  const next: Topic[] = [];
  for (const t of topics) {
    if (t.id === id) next.push(...lifted);
    else if (t.parentId !== id) next.push(t);
  }
  // A lifted name may now clash with a sibling's: the tree check refuses the delete then.
  return { topics: checked(next), removed: [id] };
}

/** IDs the tree defines, from `ids`, in their order and each once. */
export function knownTopics(topics: readonly Topic[], ids: readonly string[]): string[] {
  const known = new Set(topics.map((t) => t.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

/** Where a topic view's items come from: Journal blocks, blocks in pages, pages through their
 * edit activity, and untagged blocks that mention a tagged page (§14.3). */
export const TOPIC_SOURCES = ['journal', 'blocks', 'pages', 'mentions'] as const;
export type TopicSource = (typeof TOPIC_SOURCES)[number];

/** The most weeks one topic view request may read. */
export const TOPIC_VIEW_MAX_WEEKS = 52;
