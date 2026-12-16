// The topic picker (PLAN.md P14.6, design/journal.html "4 · Topic picker"): opened by Ctrl+Shift+D,
// "Topics…" in the block handle menu and the page menu, and the chips under a page's title. The
// targets' topics as chips on top (× removes); a search over every level showing the path; a box
// per topic (ticked, or a dash when only some targets carry it); "Create topic" for a new name, at
// the top level or under the highlighted topic (→ chooses it, ← goes back to the top level).
import {
  findTopicByName,
  matchTopics,
  topicLabel,
  topicOutline,
  type Topic,
  type TopicMatch,
} from '@mynote/model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createTopic, useTopics } from '../../services/topics';
import { Icon } from '../../ui/icon/Icon';
import { Popover, type Anchor } from '../../ui/popover/Popover';
import styles from './TopicPicker.module.css';

export interface TopicPickerProps {
  at: Anchor;
  /** Each target's topics: one list per block, or the page's own. */
  targets: readonly (readonly string[])[];
  /** Gives a topic to every target, or takes it from every target. */
  onSet(topicId: string, on: boolean): void;
  /** Escape, a press outside, or Enter. */
  onClose(): void;
}

type Row = { kind: 'topic'; match: TopicMatch } | { kind: 'create'; name: string };

function ticked(targets: TopicPickerProps['targets'], id: string): 'on' | 'some' | 'off' {
  const carrying = targets.filter((list) => list.includes(id)).length;
  if (carrying === 0) return 'off';
  return carrying === targets.length ? 'on' : 'some';
}

export function TopicPicker({ at, targets, onSet, onClose }: TopicPickerProps) {
  const topics = useTopics();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [under, setUnder] = useState<Topic | null>(null);
  const [creating, setCreating] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const name = query.replace(/\s+/g, ' ').trim();
  const rows = useMemo((): Row[] => {
    const found: Row[] = matchTopics(topics, query).map((match) => ({ kind: 'topic', match }));
    if (name && !findTopicByName(topics, name, under?.id)) found.push({ kind: 'create', name });
    return found;
  }, [topics, query, name, under]);
  // Every topic any target carries, in the tree's order; IDs the tree no longer has are left out.
  const carried = useMemo(
    () =>
      topicOutline(topics)
        .map((entry) => entry.topic)
        .filter((topic) => ticked(targets, topic.id) !== 'off'),
    [topics, targets],
  );
  const activeIndex = Math.min(active, Math.max(0, rows.length - 1));

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const toggle = (topic: Topic) => onSet(topic.id, ticked(targets, topic.id) !== 'on');

  const create = async (newName: string, close: boolean) => {
    if (creating) return;
    setCreating(true);
    const topic = await createTopic({ name: newName, ...(under ? { parentId: under.id } : {}) });
    setCreating(false);
    if (!topic) return;
    onSet(topic.id, true);
    setQuery('');
    setUnder(null);
    setActive(0);
    if (close) onClose();
    else inputRef.current?.focus();
  };

  const choose = (row: Row | undefined, close: boolean) => {
    if (!row) return;
    if (row.kind === 'create') {
      void create(row.name, close);
      return;
    }
    if (close) {
      // Enter ticks and closes: a topic already on every target stays on.
      if (ticked(targets, row.match.topic.id) !== 'on') onSet(row.match.topic.id, true);
      onClose();
    } else {
      toggle(row.match.topic);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const row = rows[activeIndex];
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((activeIndex + step + rows.length) % Math.max(1, rows.length));
        return;
      }
      case 'Enter':
        event.preventDefault();
        choose(row, true);
        return;
      case ' ':
        // Space ticks while nothing is typed; in a search it is a space.
        if (query !== '') return;
        event.preventDefault();
        choose(row, false);
        return;
      case 'ArrowRight':
        if (row?.kind !== 'topic' || event.currentTarget.selectionStart !== query.length) return;
        event.preventDefault();
        setUnder(row.match.topic);
        return;
      case 'ArrowLeft':
        if (!under || event.currentTarget.selectionStart !== 0) return;
        event.preventDefault();
        setUnder(null);
        return;
      case 'Backspace':
        // An empty search takes the last chip away.
        if (query === '' && carried.length > 0) {
          event.preventDefault();
          onSet(carried.at(-1)!.id, false);
        }
        return;
    }
  };

  return (
    <Popover at={at} onClose={onClose} testId="topic-picker" width={340}>
      {carried.length > 0 && (
        <div className={styles.chips} data-testid="topic-picker-chips">
          {carried.map((topic) => (
            <span
              key={topic.id}
              className={styles.chip}
              data-topic-color={topic.color}
              data-topic-id={topic.id}
              data-partial={ticked(targets, topic.id) === 'some' || undefined}
              title={topicLabel(topics, topic.id)}
            >
              {topic.name}
              <button
                type="button"
                className={styles.chipRemove}
                aria-label={`Remove ${topic.name}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSet(topic.id, false)}
              >
                <Icon name="x" size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className={styles.search}>
        <Icon name="search" size={15} />
        <input
          ref={inputRef}
          autoFocus
          placeholder={topics.length > 0 ? 'Find or create a topic…' : 'Name a new topic…'}
          aria-label="Find a topic"
          data-testid="topic-picker-search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className={styles.list} role="listbox" ref={listRef} aria-multiselectable="true">
        {rows.length === 0 && (
          <div className={styles.empty}>
            {topics.length === 0 ? 'No topics yet. Type a name to create one.' : 'No topics found'}
          </div>
        )}
        {rows.map((row, index) =>
          row.kind === 'topic' ? (
            <button
              key={row.match.topic.id}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={ticked(targets, row.match.topic.id) === 'on'}
              data-active={index === activeIndex || undefined}
              data-index={index}
              data-topic-id={row.match.topic.id}
              data-state={ticked(targets, row.match.topic.id)}
              data-testid="topic-option"
              className={styles.row}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => toggle(row.match.topic)}
            >
              <span className={styles.box} data-state={ticked(targets, row.match.topic.id)}>
                {ticked(targets, row.match.topic.id) === 'on' && <Icon name="tick" size={11} />}
                {ticked(targets, row.match.topic.id) === 'some' && <Icon name="minus" size={11} />}
              </span>
              <span className={styles.dot} data-topic-color={row.match.topic.color} />
              <span className={styles.label}>
                {row.match.path.length > 0 && (
                  <span className={styles.path}>{row.match.path.join(' › ')} › </span>
                )}
                {row.match.topic.name}
              </span>
              {under?.id === row.match.topic.id && <span className={styles.under}>under</span>}
            </button>
          ) : (
            <button
              key="create"
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={false}
              data-active={index === activeIndex || undefined}
              data-index={index}
              data-testid="topic-create"
              className={`${styles.row} ${index > 0 ? styles.separated : ''}`}
              disabled={creating}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(row, false)}
            >
              <Icon name="plus" size={14} />
              <span className={styles.create}>Create topic “{row.name}”</span>
              <span className={styles.under}>
                {under ? `under ${topicLabel(topics, under.id)}` : 'at the top level'}
              </span>
            </button>
          ),
        )}
      </div>
      <div className={styles.foot}>
        <span>↑↓ move</span>
        <span>Space tick</span>
        <span>Enter tick and close</span>
        <span>→ create under</span>
      </div>
    </Popover>
  );
}
