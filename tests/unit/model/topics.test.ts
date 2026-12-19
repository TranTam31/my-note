// The topic tree and the `topics` prop (PLAN.md P14.6, ARCHITECTURE.md §14.3): pure helpers for
// the tree's changes, searching it, and the prop every block type accepts through the registry.
import {
  addTopic,
  blockTypes,
  decodeTopicsProp,
  deleteTopic,
  encodeTopicsProp,
  knownTopics,
  matchTopics,
  moveTopic,
  topicLabel,
  topicOutline,
  topicTreeOf,
  topicTreeProblem,
  TopicTreeError,
  topicWithDescendants,
  updateTopic,
  type Topic,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [MUSIC, PIANO, TECHNIQUE, GUITAR, STUDY] = [1, 2, 3, 4, 5].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
];

function tree(): Topic[] {
  let topics: Topic[] = [];
  topics = addTopic(topics, { id: MUSIC, name: 'Music', color: 'purple' });
  topics = addTopic(topics, { id: PIANO, name: 'Piano', parentId: MUSIC });
  topics = addTopic(topics, { id: TECHNIQUE, name: 'Technique', parentId: PIANO });
  topics = addTopic(topics, { id: GUITAR, name: 'Guitar', parentId: MUSIC, color: 'orange' });
  topics = addTopic(topics, { id: STUDY, name: 'Học tập', color: 'blue' });
  return topics;
}

const outline = (topics: Topic[]) =>
  topicOutline(topics).map((e) => `${'  '.repeat(e.depth)}${e.topic.name}`);

describe('the topic tree', () => {
  it('nests, inherits the parent’s colour, labels paths and lists descendants', () => {
    const topics = tree();
    expect(outline(topics)).toEqual(['Music', '  Piano', '    Technique', '  Guitar', 'Học tập']);
    expect(topics.find((t) => t.id === TECHNIQUE)!.color).toBe('purple');
    expect(topicLabel(topics, TECHNIQUE)).toBe('Music › Piano › Technique');
    expect(topicWithDescendants(topics, MUSIC)).toEqual([MUSIC, PIANO, TECHNIQUE, GUITAR]);
    expect(topicTreeProblem(topics)).toBeNull();
  });

  it('refuses a cycle, a duplicate name at one level, a blank name and an unknown parent', () => {
    const topics = tree();
    expect(() => moveTopic(topics, MUSIC, { parentId: TECHNIQUE })).toThrow(TopicTreeError);
    expect(() => addTopic(topics, { id: uuid(9), name: ' music ' })).toThrow(/already/);
    expect(() => addTopic(topics, { id: uuid(9), name: '   ' })).toThrow(/needs a name/);
    expect(() => addTopic(topics, { id: uuid(9), name: 'X', parentId: uuid(99) })).toThrow();
    expect(() => updateTopic(topics, GUITAR, { name: 'piano' })).toThrow(/already/);
    // Accents count as the same letters when names are compared.
    expect(() => addTopic(topics, { id: uuid(9), name: 'Hoc tap' })).toThrow(/already/);
  });

  it('moves a topic with its sub-topics, before a sibling or last at a level', () => {
    let topics = moveTopic(tree(), GUITAR, { parentId: MUSIC, before: PIANO });
    expect(outline(topics)).toEqual(['Music', '  Guitar', '  Piano', '    Technique', 'Học tập']);
    topics = moveTopic(topics, PIANO, { parentId: undefined, before: MUSIC });
    expect(outline(topics)).toEqual(['Piano', '  Technique', 'Music', '  Guitar', 'Học tập']);
    topics = moveTopic(topics, PIANO, {});
    expect(outline(topics).at(-2)).toBe('Piano');
    expect(() => moveTopic(topics, GUITAR, { parentId: MUSIC, before: STUDY })).toThrow(
      /not at that level/,
    );
  });

  it('deletes with sub-topics, or lifts them a level in its place', () => {
    const lifted = deleteTopic(tree(), PIANO, 'lift');
    expect(lifted.removed).toEqual([PIANO]);
    expect(outline(lifted.topics)).toEqual(['Music', '  Technique', '  Guitar', 'Học tập']);
    const all = deleteTopic(tree(), MUSIC, 'delete');
    expect(new Set(all.removed)).toEqual(new Set([MUSIC, PIANO, TECHNIQUE, GUITAR]));
    expect(outline(all.topics)).toEqual(['Học tập']);
  });

  it('finds topics at every level by name or path, accents and case ignored', () => {
    const topics = tree();
    expect(matchTopics(topics, 'tech').map((m) => m.topic.id)).toEqual([TECHNIQUE]);
    expect(matchTopics(topics, 'tech')[0]!.path).toEqual(['Music', 'Piano']);
    // Words may come from the path.
    expect(matchTopics(topics, 'music tech').map((m) => m.topic.id)).toEqual([TECHNIQUE]);
    expect(matchTopics(topics, 'hoc').map((m) => m.topic.id)).toEqual([STUDY]);
    // Names starting with the query come first.
    expect(matchTopics(topics, 'pi')[0]!.topic.id).toBe(PIANO);
    expect(matchTopics(topics, '')).toHaveLength(5);
  });

  it('reads a stored tree, empty when absent or broken', () => {
    expect(topicTreeOf({ topics: tree() })).toHaveLength(5);
    expect(topicTreeOf({})).toEqual([]);
    expect(
      topicTreeOf({ topics: [{ id: MUSIC, name: 'A', color: 'gray', parentId: MUSIC }] }),
    ).toEqual([]);
    expect(knownTopics(tree(), [uuid(77), STUDY, STUDY, MUSIC])).toEqual([STUDY, MUSIC]);
  });
});

describe('the topics prop', () => {
  it('is accepted by every block type but the root, the Journal, the vocabulary and terms, and checked', () => {
    let checked = 0;
    for (const definition of blockTypes.definitions) {
      const base = sample(definition.type);
      // Where the type's own props are valid, adding topics changes nothing but the answer of the
      // root, the Journal and English study's vocabulary and terms (a term's topic is computed).
      if (!definition.props.safeParse(base).success) continue;
      checked += 1;
      const accepts = definition.props.safeParse({ ...base, topics: [MUSIC] }).success;
      expect(accepts, definition.type).toBe(
        !['workspace', 'journal', 'vocabulary', 'term'].includes(definition.type),
      );
    }
    expect(checked).toBeGreaterThanOrEqual(15);
    const paragraph = blockTypes.get('paragraph')!;
    expect(paragraph.props.safeParse({ topics: [MUSIC, MUSIC] }).success).toBe(false);
    expect(paragraph.props.safeParse({ topics: [] }).success).toBe(false);
    expect(paragraph.props.safeParse({ topics: ['music'] }).success).toBe(false);
    expect(paragraph.props.parse({ textColor: 'red', topics: [MUSIC] })).toEqual({
      textColor: 'red',
      topics: [MUSIC],
    });
    // The type's own rules still apply beside it.
    expect(paragraph.props.safeParse({ topics: [MUSIC], bogus: 1 }).success).toBe(false);
    // The Journal's own `topics` is the tree.
    expect(blockTypes.get('journal')!.props.safeParse({ topics: tree() }).success).toBe(true);
  });

  it('travels through the editor codec as a string prop, and only when there is one', () => {
    const codec = blockTypes.get('heading')!.editor!;
    const stored = { props: { level: 2, topics: [MUSIC, STUDY] }, content: [] };
    const decoded = codec.decode(stored);
    expect(decoded.props.topics).toBe(`${MUSIC} ${STUDY}`);
    const block = {
      id: uuid(50),
      type: 'heading',
      props: decoded.props,
      content: [],
      children: [],
    };
    expect(codec.encode(block, null).props).toMatchObject({ level: 2, topics: [MUSIC, STUDY] });
    // None stored: the editor's default stands, and an empty string saves nothing.
    expect(codec.decode({ props: { level: 2 }, content: [] }).props).not.toHaveProperty('topics');
    const untagged = { ...block, props: { ...decoded.props, topics: '' } };
    expect(codec.encode(untagged, null).props).not.toHaveProperty('topics');
    expect(decodeTopicsProp(`${MUSIC}  junk ${MUSIC}`)).toEqual([MUSIC]);
    expect(encodeTopicsProp([])).toBe('');
    // A page in a hosting editor is placement only: its topics are a page operation.
    const page = blockTypes.get('page')!.editor!;
    expect(page.decode({ props: { title: 'A', topics: [MUSIC] }, content: null }).props).toEqual(
      {},
    );
  });
});

/** The smallest valid props of each type, from the registry's own codecs where possible. */
function sample(type: string): Record<string, unknown> {
  const samples: Record<string, Record<string, unknown>> = {
    heading: { level: 1 },
    toggleHeading: { level: 1 },
    codeBlock: { language: 'text' },
    page: { title: 'A' },
    journal: {},
    journalWeek: { weekStart: '2026-12-14' },
    journalDay: { date: '2026-12-15' },
    database: {},
  };
  return samples[type] ?? {};
}
