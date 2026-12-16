// Manage topics (PLAN.md P14.6, design/journal.html "8 · Manage topics"): the tree defined on the
// Journal. Rename in place, pick one of the eight tag colours, add sub-topics, drag a row to
// reorder it or nest it under another, and delete a topic: one with sub-topics asks whether they
// move up a level or go too. Uses are counted with sub-topics. Every change is one worker
// operation; blocks and pages keep the IDs they carry.
import {
  childTopics,
  TOPIC_COLORS,
  topicOutline,
  topicWithDescendants,
  type Topic,
  type TopicColor,
} from '@mynote/model';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createTopic,
  deleteTopic,
  moveTopic,
  updateTopic,
  useTopicState,
} from '../../services/topics';
import { Button } from '../../ui/button/Button';
import { IconButton } from '../../ui/button/IconButton';
import { Dialog } from '../../ui/dialog/Dialog';
import { Icon } from '../../ui/icon/Icon';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import styles from './ManageTopics.module.css';

const COLOR_NAMES: Record<TopicColor, string> = {
  gray: 'Gray',
  blue: 'Blue',
  green: 'Green',
  amber: 'Amber',
  orange: 'Orange',
  red: 'Red',
  pink: 'Pink',
  purple: 'Purple',
};

/** Where a dragged topic would land: before or after a row, or inside it as its last sub-topic. */
interface Drop {
  targetId: string;
  place: 'before' | 'after' | 'inside';
}

/** The move a drop makes, or null when it would change nothing or put a topic inside itself. */
function moveFor(
  topics: readonly Topic[],
  dragged: string,
  drop: Drop,
): { parentId: string | null; before?: string } | null {
  const target = topics.find((t) => t.id === drop.targetId);
  if (!target || topicWithDescendants(topics, dragged).includes(target.id)) return null;
  if (drop.place === 'inside') return { parentId: target.id };
  const parentId = target.parentId ?? null;
  if (drop.place === 'before') return { parentId, before: target.id };
  const siblings = childTopics(topics, target.parentId).filter((t) => t.id !== dragged);
  const next = siblings[siblings.indexOf(target) + 1];
  return next ? { parentId, before: next.id } : { parentId };
}

export function ManageTopics({ onClose }: { onClose(): void }) {
  const { topics, uses, loaded } = useTopicState();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  /** A new topic being named: at the top level, or under a topic. */
  const [adding, setAdding] = useState<{ parentId?: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  const [drag, setDrag] = useState<{ id: string; drop: Drop | null } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const outline = useMemo(() => topicOutline(topics), [topics]);
  const hidden = useMemo(() => {
    const out = new Set<string>();
    for (const id of collapsed) {
      for (const below of topicWithDescendants(topics, id).slice(1)) out.add(below);
    }
    return out;
  }, [collapsed, topics]);
  const totalUses = (id: string) =>
    topicWithDescendants(topics, id).reduce((sum, t) => sum + (uses[t] ?? 0), 0);

  // Dragging by the grip: mouse events, as blocks are dragged (no native drag and drop).
  useEffect(() => {
    if (!drag) return;
    const onMove = (event: MouseEvent) => {
      const row = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('[data-topic-row]');
      const targetId = row?.dataset.topicRow;
      if (!row || !targetId || !listRef.current?.contains(row)) {
        setDrag((d) => (d ? { ...d, drop: null } : d));
        return;
      }
      const rect = row.getBoundingClientRect();
      const part = (event.clientY - rect.top) / rect.height;
      const place = part < 0.3 ? 'before' : part > 0.7 ? 'after' : 'inside';
      setDrag((d) => (d ? { ...d, drop: { targetId, place } } : d));
    };
    const onUp = () => {
      setDrag((d) => {
        if (d?.drop) {
          const move = moveFor(topics, d.id, d.drop);
          if (move) void moveTopic(d.id, move);
          if (move && d.drop.place === 'inside') {
            const parent = d.drop.targetId;
            setCollapsed((c) => new Set([...c].filter((id) => id !== parent)));
          }
        }
        return null;
      });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Escape ends the drag, not the dialog.
      event.preventDefault();
      setDrag(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [drag, topics]);

  const menuItems = (topic: Topic): MenuItem[] => [
    { label: 'Rename', icon: 'edit', testId: 'topic-rename', run: () => setEditing(topic.id) },
    {
      label: 'Color',
      icon: 'palette',
      testId: 'topic-color',
      run: () => {},
      submenu: TOPIC_COLORS.map((color) => ({
        label: COLOR_NAMES[color],
        testId: `topic-color-${color}`,
        hint: color === topic.color ? '✓' : undefined,
        run: () => void updateTopic(topic.id, { color }),
      })) as MenuItem[],
    },
    {
      label: 'Add sub-topic',
      icon: 'plus',
      testId: 'topic-add-sub',
      run: () => {
        setCollapsed((c) => new Set([...c].filter((id) => id !== topic.id)));
        setAdding({ parentId: topic.id });
      },
    },
    ...(topic.parentId !== undefined
      ? [
          {
            label: 'Move to the top level',
            icon: 'move' as const,
            testId: 'topic-to-top',
            run: () => void moveTopic(topic.id, { parentId: null }),
          },
        ]
      : []),
    {
      label: 'Delete',
      icon: 'trash',
      danger: true,
      separated: true,
      testId: 'topic-delete',
      run: () => setConfirming(topic.id),
    },
  ];

  const rowsFor = (entries: typeof outline) =>
    entries.flatMap(({ topic, depth }) => {
      if (hidden.has(topic.id)) return [];
      const hasChildren = childTopics(topics, topic.id).length > 0;
      const drop = drag?.drop?.targetId === topic.id ? drag.drop.place : undefined;
      const row = (
        <div
          key={topic.id}
          className={styles.row}
          style={{ paddingLeft: 8 + depth * 22 }}
          data-topic-row={topic.id}
          data-testid="topic-row"
          data-drop={drop}
          data-dragging={drag?.id === topic.id || undefined}
          data-editing={editing === topic.id || undefined}
        >
          <span
            className={styles.grip}
            title="Drag to reorder or to nest under another topic"
            data-testid="topic-grip"
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              setDrag({ id: topic.id, drop: null });
            }}
          >
            <Icon name="grip" size={14} />
          </span>
          <button
            type="button"
            className={styles.twisty}
            aria-label={collapsed.has(topic.id) ? 'Expand' : 'Collapse'}
            disabled={!hasChildren}
            onClick={() =>
              setCollapsed((c) => {
                const next = new Set(c);
                if (next.has(topic.id)) next.delete(topic.id);
                else next.add(topic.id);
                return next;
              })
            }
          >
            {hasChildren && (
              <Icon name={collapsed.has(topic.id) ? 'chev' : 'chev-down'} size={12} />
            )}
          </button>
          <span className={styles.dot} data-topic-color={topic.color} />
          {editing === topic.id ? (
            <NameInput
              initial={topic.name}
              onDone={(name) => {
                setEditing(null);
                if (name !== null && name !== topic.name) void updateTopic(topic.id, { name });
              }}
            />
          ) : (
            <span
              className={styles.name}
              data-testid="topic-name"
              onDoubleClick={() => setEditing(topic.id)}
            >
              {topic.name}
            </span>
          )}
          {editing === topic.id && (
            <span className={styles.swatches}>
              {TOPIC_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={styles.swatch}
                  data-topic-color={color}
                  aria-label={COLOR_NAMES[color]}
                  aria-pressed={color === topic.color}
                  // The name's input keeps the focus.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void updateTopic(topic.id, { color })}
                />
              ))}
            </span>
          )}
          <span className={styles.uses} data-testid="topic-uses">
            {totalUses(topic.id)}
          </span>
          <IconButton
            icon="dots"
            label={`${topic.name}: actions`}
            size="small"
            className={styles.more}
            data-testid="topic-menu"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({ id: topic.id, at: { x: rect.left, y: rect.bottom + 2 } });
            }}
          />
        </div>
      );
      const extra = [];
      if (confirming === topic.id) {
        extra.push(
          <ConfirmDelete
            key={`${topic.id}-confirm`}
            topic={topic}
            subtopics={topicWithDescendants(topics, topic.id).length - 1}
            uses={totalUses(topic.id)}
            onDone={() => setConfirming(null)}
          />,
        );
      }
      if (adding?.parentId === topic.id) {
        extra.push(
          <NewTopicRow
            key={`${topic.id}-new`}
            depth={depth + 1}
            parentId={topic.id}
            onDone={() => setAdding(null)}
          />,
        );
      }
      return [row, ...extra];
    });

  const menuTopic = menu ? topics.find((t) => t.id === menu.id) : undefined;

  return (
    <Dialog label="Topics" onClose={onClose} testId="manage-topics" width={600}>
      <div className={styles.head}>
        <h2>Topics</h2>
        <span className={styles.sub}>Defined in the Journal, used anywhere</span>
        <Button
          size="small"
          icon="plus"
          className={styles.newButton}
          data-testid="topic-new"
          onClick={() => setAdding({})}
        >
          New topic
        </Button>
      </div>
      <div className={styles.body} ref={listRef} data-dragging={drag ? '' : undefined}>
        {loaded && topics.length === 0 && !adding && (
          <p className={styles.empty}>
            No topics yet. Topics classify blocks and pages anywhere in the workspace.
          </p>
        )}
        {rowsFor(outline)}
        {adding && adding.parentId === undefined && (
          <NewTopicRow depth={0} onDone={() => setAdding(null)} />
        )}
      </div>
      <div className={styles.foot}>
        <span>Drag to reorder or to nest under another topic.</span>
        <Button variant="primary" size="small" data-testid="topics-done" onClick={onClose}>
          Done
        </Button>
      </div>
      {menu && menuTopic && (
        <MenuPopup at={menu.at} items={menuItems(menuTopic)} onClose={() => setMenu(null)} />
      )}
    </Dialog>
  );
}

/** A name typed in place: Enter or leaving keeps it, Escape takes it back. */
function NameInput({
  initial,
  placeholder,
  onDone,
}: {
  initial: string;
  placeholder?: string;
  onDone(name: string | null): void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name === null ? null : name.replace(/\s+/g, ' ').trim() || null);
  };
  return (
    <input
      className={styles.input}
      autoFocus
      value={value}
      placeholder={placeholder}
      aria-label="Topic name"
      data-testid="topic-name-input"
      maxLength={100}
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(value);
        } else if (event.key === 'Escape') {
          // Takes the draft back; the dialog stays open.
          event.preventDefault();
          finish(null);
        }
      }}
      onBlur={() => finish(value)}
    />
  );
}

function NewTopicRow({
  depth,
  parentId,
  onDone,
}: {
  depth: number;
  parentId?: string;
  onDone(): void;
}) {
  return (
    <div className={styles.row} style={{ paddingLeft: 8 + depth * 22 }} data-editing="">
      <span className={styles.grip} />
      <span className={styles.twisty} />
      <span className={styles.dot} data-topic-color="gray" />
      <NameInput
        initial=""
        placeholder={parentId ? 'Sub-topic name' : 'Topic name'}
        onDone={(name) => {
          onDone();
          if (name) void createTopic({ name, ...(parentId ? { parentId } : {}) });
        }}
      />
    </div>
  );
}

function ConfirmDelete({
  topic,
  subtopics,
  uses,
  onDone,
}: {
  topic: Topic;
  subtopics: number;
  uses: number;
  onDone(): void;
}) {
  const carried =
    uses === 0
      ? 'Nothing carries it yet.'
      : `${uses === 1 ? '1 block or page carries' : `${uses} blocks and pages carry`} ${
          subtopics > 0 ? 'these topics' : 'it'
        }; their text stays, only the topics go.`;
  const remove = (children: 'lift' | 'delete') => {
    onDone();
    void deleteTopic(topic.id, children);
  };
  return (
    <div className={styles.confirm} data-testid="topic-confirm-delete">
      <b>Delete “{topic.name}”?</b>
      <p>
        {subtopics > 0 && `It has ${subtopics === 1 ? '1 sub-topic' : `${subtopics} sub-topics`}. `}
        {carried}
      </p>
      <div className={styles.confirmRow}>
        {subtopics > 0 ? (
          <>
            <Button size="small" data-testid="topic-delete-lift" onClick={() => remove('lift')}>
              Move sub-topics up
            </Button>
            <Button
              size="small"
              variant="danger"
              data-testid="topic-delete-all"
              onClick={() => remove('delete')}
            >
              Delete with sub-topics
            </Button>
          </>
        ) : (
          <Button
            size="small"
            variant="danger"
            data-testid="topic-delete-confirm"
            autoFocus
            onClick={() => remove('delete')}
          >
            Delete
          </Button>
        )}
        <span className={styles.spacer} />
        <Button size="small" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
