// The topic view (PLAN.md P14.7, ARCHITECTURE.md §14.3; design/journal.html `v-topic`): read
// only. The topic tree on the left; on the right one topic (with its sub-topics, or this level
// only), a date range and the sources shown, then the items grouped by week, newest first, read
// a few weeks at a time as the reader scrolls. Filters are part of the tab's view, so they stay
// with the tab and come back with it.
import {
  isoWeek,
  localDate,
  shortDayLabel,
  topicOutline,
  topicPath,
  topicWithDescendants,
  weekRange,
  type Topic,
  type TopicSource,
} from '@mynote/model';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type {
  JournalMode,
  TopicItem,
  TopicRange,
  TopicView as TopicViewData,
  TopicWeek,
} from '../../../../shared/bridge';
import { ManageTopics } from '../../../dialogs/topics/ManageTopics';
import { call, errorMessage } from '../../../services/bridge';
import { showDayChanges } from '../../../services/edited-pages';
import { howFromEvent, nav } from '../../../services/navigation';
import { useTopicState } from '../../../services/topics';
import { useRevision } from '../../../services/workspace';
import { Icon } from '../../../ui/icon/Icon';
import type { IconName } from '../../../ui/icon/icons';
import { Menu } from '../../../ui/menu/Menu';
import pageStyles from '../../PageView.module.css';
import { ReadFrame } from './JournalMonth';
import { rangeDays } from './read-rules';
import { StaticBlocks } from './StaticBlocks';
import styles from './Read.module.css';

type TopicMode = Extract<JournalMode, { kind: 'topic' }>;

const SOURCES: { source: TopicSource; label: string; icon: IconName }[] = [
  { source: 'journal', label: 'Journal', icon: 'journal' },
  { source: 'blocks', label: 'Blocks in pages', icon: 'page' },
  { source: 'pages', label: 'Page activity', icon: 'history' },
  { source: 'mentions', label: 'Mentions', icon: 'link' },
];

const RANGES: { range: TopicRange; label: string }[] = [
  { range: 'all', label: 'All time' },
  { range: '30d', label: 'Last 30 days' },
  { range: '12m', label: 'Last 12 months' },
  { range: 'year', label: 'This year' },
  { range: 'lastYear', label: 'Last year' },
];

/** Weeks read at once; scrolling near the end reads the next ones. */
const PAGE_WEEKS = 6;

type Load =
  | { state: 'loading' }
  | { state: 'ready'; data: TopicViewData; weeks: TopicWeek[]; next: string | null }
  | { state: 'failed'; message: string };

export function TopicView({ mode }: { mode: TopicMode }) {
  const { topics, uses, loaded } = useTopicState();
  const [managing, setManaging] = useState(false);
  const topic = topics.find((t) => t.id === mode.topicId);
  const change = (next: Partial<TopicMode>, replace = true) => {
    const merged: TopicMode = { ...mode, ...next };
    const clean: TopicMode = { kind: 'topic', topicId: merged.topicId };
    if (merged.only) clean.only = true;
    if (merged.range && merged.range !== 'all') clean.range = merged.range;
    if (merged.hide && merged.hide.length > 0) clean.hide = merged.hide;
    nav.openJournal({ mode: clean, replace }, 'replace');
  };
  return (
    <ReadFrame testId="topic-view">
      <div className={styles.topicLayout}>
        <TopicNav
          topics={topics}
          uses={uses}
          current={mode.topicId}
          only={mode.only === true}
          onManage={() => setManaging(true)}
        />
        <div className={styles.topicMain}>
          {!loaded ? (
            <div className={pageStyles.placeholder}>Loading…</div>
          ) : topic ? (
            <TopicItems
              key={JSON.stringify(mode)}
              mode={mode}
              topic={topic}
              topics={topics}
              onChange={change}
            />
          ) : (
            <div className={pageStyles.notice} role="alert" data-testid="topic-gone">
              This topic was deleted.
            </div>
          )}
        </div>
      </div>
      {managing && createPortal(<ManageTopics onClose={() => setManaging(false)} />, document.body)}
    </ReadFrame>
  );
}

function TopicNav({
  topics,
  uses,
  current,
  only,
  onManage,
}: {
  topics: readonly Topic[];
  uses: Record<string, number>;
  current: string;
  only: boolean;
  onManage(): void;
}) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const within = new Set(only ? [current] : topicWithDescendants(topics, current));
  const hidden = (topic: Topic) =>
    topicPath(topics, topic.id)
      .slice(0, -1)
      .some((t) => closed.has(t.id));
  const total = (id: string) =>
    topicWithDescendants(topics, id).reduce((sum, t) => sum + (uses[t] ?? 0), 0);
  return (
    <nav className={styles.topicNav} aria-label="Topics" data-testid="topic-nav">
      <div className={styles.navHead}>
        Topics
        <button type="button" data-testid="topic-manage" onClick={onManage}>
          Manage
        </button>
      </div>
      {topicOutline(topics)
        .filter((entry) => !hidden(entry.topic))
        .map(({ topic, depth }) => {
          const hasChildren = topics.some((t) => t.parentId === topic.id);
          const open = (event: MouseEvent) =>
            nav.openJournal({ mode: { kind: 'topic', topicId: topic.id } }, howFromEvent(event));
          return (
            <div
              key={topic.id}
              className={styles.navRow}
              data-current={topic.id === current ? 'true' : undefined}
              data-within={within.has(topic.id) && topic.id !== current ? 'true' : undefined}
              style={{ paddingLeft: 6 + depth * 16 }}
            >
              <button
                type="button"
                className={styles.navTwisty}
                aria-label={closed.has(topic.id) ? 'Expand' : 'Collapse'}
                disabled={!hasChildren}
                onClick={() =>
                  setClosed((now) => {
                    const next = new Set(now);
                    if (next.has(topic.id)) next.delete(topic.id);
                    else next.add(topic.id);
                    return next;
                  })
                }
              >
                {hasChildren && (
                  <Icon name={closed.has(topic.id) ? 'chev' : 'chev-down'} size={11} />
                )}
              </button>
              <button
                type="button"
                className={styles.navTopic}
                data-testid="topic-nav-row"
                data-topic-id={topic.id}
                aria-current={topic.id === current ? 'page' : undefined}
                onClick={open}
                onAuxClick={(event) => event.button === 1 && open(event)}
              >
                <span className={styles.dot} data-topic-color={topic.color} />
                <span className={styles.navName}>{topic.name}</span>
                <span className={styles.navCount}>{total(topic.id) || ''}</span>
              </button>
            </div>
          );
        })}
      {topics.length === 0 && <p className={styles.navEmpty}>No topics yet.</p>}
    </nav>
  );
}

function TopicItems({
  mode,
  topic,
  topics,
  onChange,
}: {
  mode: TopicMode;
  topic: Topic;
  topics: readonly Topic[];
  onChange(next: Partial<TopicMode>, replace?: boolean): void;
}) {
  const revision = useRevision();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const hide = new Set(mode.hide ?? []);
  const sources = SOURCES.map((s) => s.source).filter((s) => !hide.has(s));
  const base = {
    topicId: mode.topicId,
    subTopics: mode.only !== true,
    sources,
    ...rangeDays(mode.range, localDate(new Date())),
  };
  const baseKey = JSON.stringify(base);
  const loadedWeeks = useRef(PAGE_WEEKS);
  // The first weeks, again whenever the store changes (as many as were shown, so the reader keeps
  // their place).
  useEffect(() => {
    let cancelled = false;
    const weeks = Math.min(52, Math.max(PAGE_WEEKS, loadedWeeks.current));
    call('topics.view', { ...(JSON.parse(baseKey) as typeof base), weeks }).then(
      (data) => {
        if (cancelled) return;
        loadedWeeks.current = data.weeks.length;
        setLoad({ state: 'ready', data, weeks: data.weeks, next: data.next });
      },
      (error: unknown) => !cancelled && setLoad({ state: 'failed', message: errorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
    // `base` is read through its key.
  }, [baseKey, revision]);

  // Older weeks, read when the end of the list comes near.
  const sentinel = useRef<HTMLDivElement>(null);
  const reading = useRef(false);
  const next = load.state === 'ready' ? load.next : null;
  useEffect(() => {
    const target = sentinel.current;
    if (!target || !next) return;
    const root = target.closest<HTMLElement>('[data-testid="main-view"]');
    const observer = new IntersectionObserver(
      (entries) => {
        if (reading.current || !entries.some((e) => e.isIntersecting)) return;
        reading.current = true;
        void call('topics.view', {
          ...(JSON.parse(baseKey) as typeof base),
          before: next,
          weeks: PAGE_WEEKS,
        })
          .then((data) => {
            setLoad((current) => {
              if (current.state !== 'ready' || current.next !== next) return current;
              const weeks = [...current.weeks, ...data.weeks];
              loadedWeeks.current = weeks.length;
              return { ...current, weeks, next: data.next };
            });
          })
          .catch(() => {})
          .finally(() => {
            reading.current = false;
          });
      },
      { root, rootMargin: '100% 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [next, baseKey]);

  const subTopics = topicWithDescendants(topics, topic.id).length - 1;
  const counts = load.state === 'ready' ? load.data.counts : null;
  const range = RANGES.find((r) => r.range === (mode.range ?? 'all'))!;
  const path = topicPath(topics, topic.id);

  return (
    <>
      <div className={styles.topicTitle}>
        <h1 className={styles.title} data-testid="read-title">
          <span className={styles.hash} data-topic-color={topic.color}>
            #
          </span>{' '}
          {path.map((t) => t.name).join(' › ')}
        </h1>
      </div>
      <p className={styles.topicSub} data-testid="topic-summary">
        {[
          subTopics > 0 ? `${subTopics} ${subTopics === 1 ? 'sub-topic' : 'sub-topics'}` : null,
          counts ? `${counts.journal} Journal ${counts.journal === 1 ? 'block' : 'blocks'}` : null,
          counts ? `${counts.blocks} ${counts.blocks === 1 ? 'block' : 'blocks'} in pages` : null,
          load.state === 'ready'
            ? `${load.data.pageCount} ${load.data.pageCount === 1 ? 'page' : 'pages'} and their sub-pages`
            : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <div className={styles.filters}>
        <div className={styles.seg} role="group" aria-label="Sub-topics">
          <button
            type="button"
            aria-pressed={mode.only !== true}
            data-testid="topic-with-sub"
            onClick={() => onChange({ only: undefined })}
          >
            With sub-topics
          </button>
          <button
            type="button"
            aria-pressed={mode.only === true}
            data-testid="topic-only"
            onClick={() => onChange({ only: true })}
          >
            This level only
          </button>
        </div>
        <Menu
          label="Date range"
          testId="topic-range"
          className={styles.src}
          items={() =>
            RANGES.map((r) => ({
              label: r.label,
              testId: `topic-range-${r.range}`,
              ...(r.range === range.range ? { hint: '✓' } : {}),
              run: () => onChange({ range: r.range }),
            }))
          }
        >
          <Icon name="cal" size={13} />
          {range.label}
          <Icon name="chev-down" size={11} />
        </Menu>
      </div>
      <div className={[styles.filters, styles.sources].join(' ')}>
        {SOURCES.map(({ source, label, icon }) => (
          <button
            key={source}
            type="button"
            className={styles.src}
            aria-pressed={!hide.has(source)}
            data-testid={`topic-source-${source}`}
            onClick={() => {
              const nextHide = new Set(hide);
              if (nextHide.has(source)) nextHide.delete(source);
              else nextHide.add(source);
              onChange({ hide: SOURCES.map((s) => s.source).filter((s) => nextHide.has(s)) });
            }}
          >
            <Icon name={icon} size={13} />
            {label}
            {counts && <span className={styles.srcCount}>{counts[source]}</span>}
          </button>
        ))}
      </div>
      {load.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
      {load.state === 'failed' && (
        <div className={pageStyles.notice} role="alert">
          {load.message}
        </div>
      )}
      {load.state === 'ready' && load.weeks.length === 0 && (
        <p className={styles.empty} data-testid="read-empty">
          Nothing here{mode.range && mode.range !== 'all' ? ' in this range' : ''}.
        </p>
      )}
      {load.state === 'ready' &&
        load.weeks.map((week) => <TopicWeekSection key={week.weekStart} week={week} />)}
      {next && (
        <div ref={sentinel} className={styles.more} data-testid="topic-more">
          <span className={styles.moreLine} />
          Older weeks load as you scroll
          <span className={styles.moreLine} />
        </div>
      )}
    </>
  );
}

function TopicWeekSection({ week }: { week: TopicWeek }) {
  const openWeek = (event: MouseEvent) => {
    if (week.weekId) nav.openJournal({ weekId: week.weekId }, howFromEvent(event));
  };
  return (
    <section className={styles.tweek} data-testid="topic-week" data-week-start={week.weekStart}>
      <header className={styles.tweekHead}>
        Week {isoWeek(week.weekStart).week}
        <span>
          {weekRange(week.weekStart)}
          {week.title ? ` · ${week.title}` : ''}
        </span>
        {week.weekId && (
          <button
            type="button"
            className={styles.tweekOpen}
            data-testid="topic-open-week"
            onClick={openWeek}
            onAuxClick={(event) => event.button === 1 && openWeek(event)}
          >
            Open week
          </button>
        )}
      </header>
      {week.items.map((item) => (
        <TopicItemRow key={itemKey(item)} item={item} />
      ))}
    </section>
  );
}

function itemKey(item: TopicItem): string {
  return item.kind === 'block' ? item.id : `${item.page.id}:${item.date}`;
}

function TopicItemRow({ item }: { item: TopicItem }) {
  if (item.kind === 'activity') return <ActivityRow item={item} />;
  const openWeek = (event: MouseEvent) => {
    if (item.weekId) nav.openJournal({ weekId: item.weekId }, howFromEvent(event));
  };
  const openBlock = (event: MouseEvent) => nav.openBlock(item.id, howFromEvent(event));
  const date = item.weekLevel ? (
    <span className={styles.weekTag}>Week</span>
  ) : (
    shortDayLabel(item.date)
  );
  return (
    <div
      className={styles.titem}
      data-testid="topic-item"
      data-source={item.source}
      data-block-id={item.id}
    >
      {item.weekId ? (
        <button type="button" className={styles.tdate} title="Open the week" onClick={openWeek}>
          {date}
        </button>
      ) : (
        <span className={styles.tdate}>{date}</span>
      )}
      <div className={styles.tbody}>
        <StaticBlocks rows={item.rows} roots={[item.id]} />
        {item.source === 'blocks' && item.page && (
          <button type="button" className={styles.from} onClick={openBlock}>
            <Icon name="page" size={12} />
            in {item.page.icon ? `${item.page.icon} ` : ''}
            {[...item.page.path, item.page.title || 'Untitled'].join(' › ')} · created this day
          </button>
        )}
        {item.source === 'mentions' && (
          <button
            type="button"
            className={styles.from}
            onClick={item.weekId ? openWeek : openBlock}
          >
            <Icon name="link" size={12} />
            Not tagged: mentions {item.mentions?.title || 'a page'}
            {item.page ? ` · in ${item.page.title || 'Untitled'}` : ''}
          </button>
        )}
      </div>
    </div>
  );
}

function ActivityRow({ item }: { item: Extract<TopicItem, { kind: 'activity' }> }) {
  const open = (event: MouseEvent) => {
    const how = howFromEvent(event);
    showDayChanges(item.page.id, item.date);
    nav.openPage(item.page.id, how === 'replace' ? 'peek' : how);
  };
  return (
    <div className={styles.titem} data-testid="topic-item" data-source="pages">
      <span className={styles.tdate}>{shortDayLabel(item.date)}</span>
      <div className={styles.tbody}>
        <button
          type="button"
          className={styles.actRow}
          data-testid="topic-activity"
          data-page-id={item.page.id}
          onClick={open}
          onAuxClick={(event) => event.button === 1 && open(event)}
        >
          <span aria-hidden="true">{item.page.icon ?? '📄'}</span>
          <span className={styles.actTitle}>{item.page.title || 'Untitled'}</span>
          <span className={styles.actWhy}>
            {item.via === 'tagged' ? 'tagged' : 'sub-page of a tagged page'}
          </span>
          <span className={styles.counts}>
            {item.added > 0 && <span className={styles.added}>+{item.added}</span>}
            {item.changed > 0 && <span className={styles.changed}>~{item.changed}</span>}
            {item.removed > 0 && <span className={styles.removed}>−{item.removed}</span>}
          </span>
        </button>
      </div>
    </div>
  );
}
