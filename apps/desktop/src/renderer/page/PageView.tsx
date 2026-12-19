// A page as shown in the main view or the side peek (ARCHITECTURE.md §9.1, §9.2,
// design/ui-prototype.html "Page"): icon, editable title, created / edited line, a record's
// properties, the editor, and "Linked from". A page in the trash or deleted for good shows what
// happened instead of an empty editor. The main view's breadcrumb is in its bar (shell/view).
import {
  knownTopics,
  pageLayoutOf,
  topicPath,
  type BlockRow,
  type PageLayout,
} from '@mynote/model';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backlink, RecoveryEntry, ScrollAnchor } from '../../shared/bridge';
import { RecordProperties } from '../blocks/database/RecordProperties';
import { PageEditor, type Reveal } from '../editor/PageEditor';
import { EditorBoundary } from './EditorBoundary';
import { call, errorMessage } from '../services/bridge';
import { GoneView } from './GoneView';
import { IconPicker } from '../ui/icon-picker/IconPicker';
import { exactTime, relativeTime } from '../ui/when';
import { useSavedAt } from '../editor/saving/save-status';
import { Button } from '../ui/button/Button';
import { Icon } from '../ui/icon/Icon';
import { howFromEvent, nav } from '../services/navigation';
import { restorePage, updatePage } from '../services/page-actions';
import styles from './PageView.module.css';
import { takeReveal } from './reveal';
import { TermChips } from './terms/TermChips';
import { TermView } from './terms/TermView';
import { restoreTerm } from '../services/terms';
import { DayChanges } from './DayChanges';
import { useDayChanges } from '../services/edited-pages';
import { usePinch } from './use-pinch';
import { applyAnchor, topAnchor } from './scroll-anchor';
import { clearLayoutPreview, sameLayout, useLayoutPreview } from '../services/page-layout';
import { useTarget } from '../services/targets';
import { useRevision } from '../services/workspace';
import { TopicPicker } from '../dialogs/topics/TopicPicker';
import {
  onPageTopicsRequest,
  requestPageTopics,
  setPageTopics,
  useTopics,
} from '../services/topics';
import type { Anchor } from '../ui/popover/Popover';

type Load =
  | { state: 'loading' }
  | {
      state: 'ready';
      /** The root's type: a term shows its own view (§14.6). */
      type: string;
      rows: BlockRow[];
      title: string;
      icon: string | undefined;
      layout: PageLayout;
      locked: boolean;
      createdAt: number;
      editedAt: number;
    }
  | { state: 'gone'; reason: 'trash' | 'missing' }
  | { state: 'failed'; message: string };

const TITLE_SAVE_MS = 400;
/** How long a restored reading position is held while content above it lays out. */
const PLACE_HOLD_MS = 3000;

export interface PageViewProps {
  pageId: string;
  role: 'main' | 'peek';
  /** Reading position to restore once the page is rendered: a block when known, else pixels. */
  initialScroll: number;
  initialAnchor?: ScrollAnchor | undefined;
  onScroll(top: number, anchor: ScrollAnchor | undefined): void;
  /** The page is loaded, with this many blocks (tabs keep only pages small enough, P13.2). */
  onLoaded?(pageId: string, blocks: number): void;
  recoveries: RecoveryEntry[];
  onRecoveryHandled(pageId: string): void;
  /** The page went to the trash or was deleted while shown (the side peek closes). */
  onGone?(): void;
  /** Main view: go back in the tab's history, when there is somewhere to go. */
  onBack?: (() => void) | undefined;
  /** Main view: close the tab. */
  onCloseTab?: (() => void) | undefined;
}

export function PageView(props: PageViewProps) {
  const { pageId, role, initialScroll, initialAnchor, onScroll, onLoaded, onGone } = props;
  const [load, setLoad] = useState<Load & { generation: number }>({
    state: 'loading',
    generation: 0,
  });
  const [reveal] = useState<Reveal | null>(() => takeReveal(pageId));
  /** Bumped after Restore: the label cache may not have seen the page in the trash at all. */
  const [reloads, setReloads] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  usePinch(frameRef, scrollRef);
  const target = useTarget(pageId);
  // Opened from the Journal's Edited pages: that day's changes are tinted (§14.3).
  const changesDay = useDayChanges(pageId);
  const preview = useLayoutPreview(pageId);
  // In the trash or deleted while shown (sidebar, another editor): no editor, a notice instead.
  const goneNow = target !== undefined && target.state !== 'live' ? target.state : null;

  const onLoadedRef = useRef(onLoaded);
  useEffect(() => {
    onLoadedRef.current = onLoaded;
  });

  // Loads the page; again after it comes back from the trash.
  useEffect(() => {
    if (goneNow) return;
    let cancelled = false;
    void (async () => {
      let next: Load;
      try {
        const asked = performance.now();
        const tree = await call('blocks.loadTree', { rootId: pageId });
        // A User Timing measure, so performance checks can see the load's share (§12.2).
        performance.measure('mynote:load-page', { start: asked, end: performance.now() });
        const props = tree.root.props as { title: string; icon?: string };
        next = {
          state: 'ready',
          type: tree.root.type,
          rows: tree.rows,
          title: props.title,
          icon: props.icon,
          layout: pageLayoutOf(tree.root.props),
          locked: (tree.root.props as { locked?: true }).locked === true,
          createdAt: tree.createdAt,
          editedAt: tree.editedAt,
        };
      } catch (error) {
        const path = await call('pages.path', { id: pageId }).catch(() => null);
        next =
          path && path.state !== 'live'
            ? { state: 'gone', reason: path.state }
            : { state: 'failed', message: errorMessage(error) };
      }
      if (cancelled) return;
      setLoad((current) => ({ ...next, generation: current.generation + 1 }));
      if (next.state === 'ready') onLoadedRef.current?.(pageId, next.rows.length);
    })();
    return () => {
      cancelled = true;
    };
  }, [pageId, goneNow, reloads]);

  // A side peek closes when its page goes away (§9.2).
  useEffect(() => {
    if (goneNow && onGone) onGone();
  }, [goneNow, onGone]);

  const contentRef = useRef<HTMLDivElement>(null);
  const lastScroll = useRef(0);
  const lastAnchor = useRef<ScrollAnchor | undefined>(undefined);
  // A page opened at a reading position stays invisible until it is placed there, so the jump
  // from the top never shows (PLAN.md P13.2).
  const [atPosition] = useState(() => initialScroll > 0 || initialAnchor !== undefined);
  const [placing, setPlacing] = useState(atPosition);
  const holdRef = useRef<(() => void) | null>(null);
  const onReady = useCallback(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;
    const place = () => {
      if (initialAnchor && applyAnchor(element, initialAnchor)) return;
      if (initialScroll > 0) element.scrollTop = initialScroll;
    };
    place();
    setPlacing(false);
    if (!initialAnchor && initialScroll <= 0) return;
    // Content that lays out late (images, code colours, equations, database views) changes the
    // height above the place: keep it there until the reader moves or a few seconds pass. A
    // resize observer runs after layout and before paint, so no jump shows.
    const observer = new ResizeObserver(place);
    observer.observe(content);
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const type of ['wheel', 'mousedown', 'keydown', 'touchstart'] as const) {
        element.removeEventListener(type, stop, true);
      }
      holdRef.current = null;
    };
    const timer = window.setTimeout(stop, PLACE_HOLD_MS);
    for (const type of ['wheel', 'mousedown', 'keydown', 'touchstart'] as const) {
      element.addEventListener(type, stop, true);
    }
    holdRef.current = stop;
  }, [initialScroll, initialAnchor]);
  useEffect(() => () => holdRef.current?.(), []);
  // Never left invisible: an editor that fails shows a notice instead and reports no ready.
  const loaded = load.state === 'ready';
  useEffect(() => {
    if (!placing || !loaded) return;
    const timer = window.setTimeout(() => setPlacing(false), 1000);
    return () => window.clearTimeout(timer);
  }, [placing, loaded]);

  const scrollTimer = useRef<number | null>(null);
  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    lastScroll.current = element.scrollTop;
    if (scrollTimer.current !== null) return;
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = null;
      const content = contentRef.current;
      // Taken while shown: a kept tab's hidden view has no layout to read.
      if (element.isConnected && content) lastAnchor.current = topAnchor(element, content);
      onScroll(lastScroll.current, lastAnchor.current);
    }, 200);
  };
  useEffect(
    () => () => {
      if (scrollTimer.current !== null) {
        window.clearTimeout(scrollTimer.current);
        onScroll(lastScroll.current, lastAnchor.current);
      }
    },
    // Report the last position once, when the view goes away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const isTerm = target?.type === 'term' || (load.state === 'ready' && load.type === 'term');
  const restore = () =>
    void (isTerm ? restoreTerm(pageId) : restorePage(pageId)).then(
      (ok) => ok && setReloads((n) => n + 1),
    );
  // Width and alignment (PLAN.md P13.8): the panel's while it changes them, else the store's
  // once known (it follows every view), else the value loaded with the page.
  const stored: PageLayout =
    target?.state === 'live' ? (target.layout ?? {}) : load.state === 'ready' ? load.layout : {};
  const layout = preview ?? stored;
  // Locked against editing (§6.3): the store's once known, so locking anywhere reaches every view.
  const locked =
    target?.state === 'live' ? target.locked === true : load.state === 'ready' && load.locked;
  useEffect(() => {
    if (preview && sameLayout(preview, stored)) clearLayoutPreview(pageId);
  });

  return (
    // The frame clips the scroll area when a pinch magnifies it (PLAN.md P13.4, use-pinch.ts).
    <div ref={frameRef} className={styles.frame}>
      {changesDay !== null && load.state === 'ready' && !goneNow && (
        <DayChanges key={changesDay} pageId={pageId} day={changesDay} scrollRef={scrollRef} />
      )}
      <div
        ref={scrollRef}
        className={[styles.scroll, role === 'peek' ? styles.peek : ''].join(' ')}
        onScroll={handleScroll}
        data-page-width={layout.width}
        data-page-align={layout.align}
        data-testid={role === 'main' ? 'main-view' : 'peek-view'}
        data-zoom-area
        data-page-id={pageId}
        data-day-changes={changesDay ?? undefined}
      >
        <div
          ref={contentRef}
          className={[
            styles.content,
            // The slide-in would move it by a few pixels after it was placed.
            atPosition ? styles.atPosition : '',
            placing && load.state === 'ready' ? styles.placing : '',
          ].join(' ')}
          style={layout.width !== undefined ? { maxWidth: `${layout.width}%` } : undefined}
          data-align={layout.align}
        >
          {goneNow && (
            <GoneView
              pageId={pageId}
              reason={goneNow}
              onRestore={restore}
              onBack={props.onBack}
              onCloseTab={props.onCloseTab}
            />
          )}
          {!goneNow && load.state === 'loading' && (
            <div className={styles.placeholder}>Loading…</div>
          )}
          {!goneNow && load.state === 'failed' && (
            <div className={styles.notice} role="alert">
              {load.message}
            </div>
          )}
          {!goneNow && load.state === 'gone' && (
            <GoneView
              pageId={pageId}
              reason={load.reason}
              onRestore={restore}
              onBack={props.onBack}
              onCloseTab={props.onCloseTab}
            />
          )}
          {!goneNow && load.state === 'ready' && load.type === 'term' && (
            <TermView
              termId={pageId}
              role={role}
              rows={load.rows}
              generation={load.generation}
              recovery={props.recoveries.find((r) => r.pageId === pageId) ?? null}
              onRecoveryHandled={() => props.onRecoveryHandled(pageId)}
              onReady={onReady}
            />
          )}
          {!goneNow && load.state === 'ready' && load.type !== 'term' && (
            <>
              <PageHeader
                pageId={pageId}
                role={role}
                title={load.title}
                icon={load.icon}
                createdAt={load.createdAt}
                editedAt={load.editedAt}
                locked={locked}
              />
              <div className={styles.properties}>
                <RecordProperties pageId={pageId} />
              </div>
              <EditorBoundary key={`${pageId}:${load.generation}`}>
                <PageEditor
                  pageId={pageId}
                  rows={load.rows}
                  role={role}
                  reveal={reveal}
                  recovery={props.recoveries.find((r) => r.pageId === pageId) ?? null}
                  onRecoveryHandled={() => props.onRecoveryHandled(pageId)}
                  onReady={onReady}
                  locked={locked}
                />
              </EditorBoundary>
              <Backlinks pageId={pageId} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Icon and title: saved through their own operation, never by the parent's editor (§6.5). */
function PageHeader({
  pageId,
  role,
  title: storedTitle,
  icon: storedIcon,
  createdAt,
  editedAt,
  locked,
}: {
  pageId: string;
  role: 'main' | 'peek';
  title: string;
  icon: string | undefined;
  createdAt: number;
  editedAt: number;
  /** A locked page keeps its title and icon (§6.3). */
  locked: boolean;
}) {
  const target = useTarget(pageId);
  // What is typed or picked shows until the store has it; a rename elsewhere (sidebar) shows
  // up here otherwise.
  const [draft, setDraft] = useState<string | null>(null);
  const [iconDraft, setIconDraft] = useState<{ value: string | undefined } | null>(null);
  const [focused, setFocused] = useState(false);
  const [picking, setPicking] = useState(false);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const live = target?.state === 'live';
  const storeTitle = live && target.title !== undefined ? target.title : storedTitle;
  const storeIcon = live ? target.icon : storedIcon;
  if (draft !== null && !focused && storeTitle === draft) setDraft(null);
  if (iconDraft !== null && storeIcon === iconDraft.value) setIconDraft(null);
  const title = draft ?? storeTitle;
  const icon = iconDraft ? iconDraft.value : storeIcon;

  const save = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const value = pending.current;
    pending.current = null;
    if (value !== null) void updatePage(pageId, { title: value });
  }, [pageId]);
  useEffect(() => save, [save]);

  return (
    <header className={styles.header}>
      <div className={styles.iconRow}>
        {icon ? (
          <button
            type="button"
            className={styles.icon}
            data-testid="page-icon"
            aria-label="Change icon"
            title={locked ? undefined : 'Change icon'}
            disabled={locked}
            onClick={() => setPicking((p) => !p)}
          >
            {icon}
          </button>
        ) : locked ? null : (
          <div className={styles.hints}>
            <Button
              variant="text"
              size="small"
              icon="plus"
              data-testid="page-icon"
              onClick={() => setPicking((p) => !p)}
            >
              Add icon
            </Button>
          </div>
        )}
        {picking && !locked && (
          <IconPicker
            onPick={(next) => {
              setPicking(false);
              setIconDraft({ value: next ?? undefined });
              void updatePage(pageId, { icon: next });
            }}
            onClose={() => setPicking(false)}
          />
        )}
      </div>
      <input
        className={styles.title}
        data-testid="page-title"
        spellCheck
        placeholder="Untitled"
        value={title}
        readOnly={locked}
        maxLength={10_000}
        onChange={(event) => {
          setDraft(event.target.value);
          pending.current = event.target.value;
          if (timer.current !== null) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(save, TITLE_SAVE_MS);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          save();
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyD') {
            event.preventDefault();
            requestPageTopics(pageId, role);
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            save();
            event.currentTarget
              .closest(`.${styles.content}`)
              ?.querySelector<HTMLElement>('.bn-editor')
              ?.focus();
          }
        }}
      />
      <PageTopics pageId={pageId} role={role} />
      <TermChips pageId={pageId} role={role} />
      <PageMeta statusKey={`${role}:${pageId}`} createdAt={createdAt} editedAt={editedAt} />
    </header>
  );
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The page's topics as chips under its title (design/journal.html "6 · Page topics"): shown once
 * the page has one, with the path faded, × to remove and Add topic. Set by a page operation, never
 * by the hosting editor (§14.3). The picker opens from here, the page menu and Ctrl+Shift+D in
 * the title.
 */
function PageTopics({ pageId, role }: { pageId: string; role: 'main' | 'peek' }) {
  const target = useTarget(pageId);
  const tree = useTopics();
  const stored = target?.state === 'live' ? (target.topics ?? []) : [];
  // What was picked shows until the store has it.
  const [draft, setDraft] = useState<string[] | null>(null);
  if (draft !== null && sameList(draft, stored)) setDraft(null);
  const ids = draft ?? stored;
  const shown = knownTopics(tree, ids);
  const [at, setAt] = useState<Anchor | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLElement | null>(null);

  useEffect(
    () =>
      onPageTopicsRequest((id, view) => {
        if (id !== pageId || view !== role) return;
        const focused = document.activeElement;
        backRef.current = focused instanceof HTMLElement ? focused : null;
        const anchor =
          rowRef.current ??
          document.querySelector(
            `[data-page-id="${CSS.escape(pageId)}"] [data-testid="page-title"]`,
          );
        const rect = anchor?.getBoundingClientRect();
        if (rect) setAt({ x: rect.left, y: rect.bottom + 4 });
      }),
    [pageId, role],
  );

  const set = (topicId: string, on: boolean) => {
    const next = on
      ? ids.includes(topicId)
        ? ids
        : [...ids, topicId]
      : ids.filter((id) => id !== topicId);
    if (sameList(next, ids)) return;
    // IDs the tree no longer defines are not sent back: the worker would refuse them.
    const kept = knownTopics(tree, next);
    setDraft(kept);
    void setPageTopics(pageId, kept).then((ok) => {
      if (!ok) setDraft(null);
    });
  };

  const close = () => {
    setAt(null);
    if (backRef.current?.isConnected) backRef.current.focus({ preventScroll: true });
    backRef.current = null;
  };

  return (
    <>
      {shown.length > 0 && (
        <div className={styles.topics} ref={rowRef} data-testid="page-topics">
          {shown.map((id) => {
            const path = topicPath(tree, id);
            const topic = path.at(-1)!;
            return (
              <span
                key={id}
                className={styles.topic}
                data-topic-color={topic.color}
                data-topic-id={id}
              >
                <button
                  type="button"
                  className={styles.topicName}
                  title="Open this topic (Add topic changes them)"
                  data-testid="page-topic-open"
                  onClick={(event) =>
                    nav.openJournal({ mode: { kind: 'topic', topicId: id } }, howFromEvent(event))
                  }
                  onAuxClick={(event) =>
                    event.button === 1 &&
                    nav.openJournal({ mode: { kind: 'topic', topicId: id } }, 'newTab')
                  }
                >
                  {path.length > 1 && (
                    <span className={styles.topicPath}>
                      {path
                        .slice(0, -1)
                        .map((t) => t.name)
                        .join(' › ')}{' '}
                      ›{' '}
                    </span>
                  )}
                  {topic.name}
                </button>
                <button
                  type="button"
                  className={styles.topicRemove}
                  aria-label={`Remove ${topic.name}`}
                  data-testid="page-topic-remove"
                  onClick={() => set(id, false)}
                >
                  <Icon name="x" size={10} />
                </button>
              </span>
            );
          })}
          <Button
            variant="text"
            size="small"
            icon="plus"
            data-testid="page-topic-add"
            onClick={(event) => {
              backRef.current = null;
              const rect = event.currentTarget.getBoundingClientRect();
              setAt({ x: rect.left, y: rect.bottom + 4 });
            }}
          >
            Add topic
          </Button>
        </div>
      )}
      {at && <TopicPicker at={at} targets={[ids]} onSet={set} onClose={close} />}
    </>
  );
}

/** "Created … · Edited …"; Edited moves to now when this editor's changes are saved. */
function PageMeta({
  statusKey,
  createdAt,
  editedAt: loadedEditedAt,
}: {
  statusKey: string;
  createdAt: number;
  editedAt: number;
}) {
  const savedAt = useSavedAt(statusKey);
  const [now, setNow] = useState(() => Date.now());
  // Relative times move on while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const editedAt = Math.max(loadedEditedAt, savedAt ?? 0);
  return (
    <div className={styles.meta} data-testid="page-meta">
      <span title={exactTime(createdAt)}>
        <Icon name="clock" size={13} />
        Created {relativeTime(createdAt, now)}
      </span>
      {editedAt - createdAt >= 60_000 && (
        <span title={exactTime(editedAt)} data-testid="page-edited">
          <Icon name="edit" size={13} />
          Edited {relativeTime(editedAt, now)}
        </span>
      )}
    </div>
  );
}

function Backlinks({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const [links, setLinks] = useState<Backlink[]>([]);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void call('pages.backlinks', { id: pageId })
      .then((result) => {
        if (!cancelled) setLinks(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);
  if (links.length === 0) return null;
  return (
    <section className={styles.backlinks} data-testid="backlinks" data-open={open}>
      <h2>
        <button
          type="button"
          className={styles.backlinksToggle}
          aria-expanded={open}
          data-testid="backlinks-toggle"
          onClick={() => setOpen((o) => !o)}
        >
          <span className={open ? styles.chevronOpen : styles.chevron}>
            <Icon name="chev" size={12} />
          </span>
          <Icon name="link" size={14} />
          Linked from {links.length === 1 ? '1 place' : `${links.length} places`}
        </button>
      </h2>
      <div className={styles.backlinksBody}>
        <ul inert={!open}>
          {links.map((link) => (
            <li key={link.sourceId}>
              <button
                type="button"
                data-testid="backlink"
                data-source-id={link.sourceId}
                onClick={(event) => nav.openBlock(link.sourceId, howFromEvent(event))}
              >
                <span className={styles.backlinkPage}>
                  <span aria-hidden="true">{link.pageIcon ?? '📄'}</span>
                  {link.pageTitle || 'Untitled'}
                </span>
                <span className={styles.backlinkText}>{link.text}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
