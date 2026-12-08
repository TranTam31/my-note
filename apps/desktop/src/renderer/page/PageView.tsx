// A page as shown in the main view or the side peek (ARCHITECTURE.md §9.1, §9.2): breadcrumb,
// icon, editable title, the editor, and "Linked from". A page in the trash or deleted for good
// shows a notice instead of an empty editor.
import type { BlockRow } from '@mynote/model';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Backlink, PagePath, RecoveryEntry } from '../../shared/bridge';
import { RecordProperties } from '../blocks/database/RecordProperties';
import { PageEditor, type Reveal } from '../editor/PageEditor';
import { call, errorMessage } from '../services/bridge';
import { IconPicker } from './IconPicker';
import { howFromEvent, nav } from '../services/navigation';
import { restorePage, updatePage } from '../services/page-actions';
import styles from './PageView.module.css';
import { takeReveal } from './reveal';
import { useTarget } from '../services/targets';
import { useRevision } from '../services/workspace';

type Load =
  | { state: 'loading' }
  | { state: 'ready'; rows: BlockRow[]; title: string; icon: string | undefined }
  | { state: 'gone'; reason: 'trash' | 'missing' }
  | { state: 'failed'; message: string };

const TITLE_SAVE_MS = 400;

export interface PageViewProps {
  pageId: string;
  role: 'main' | 'peek';
  /** Reading position to restore once the page is rendered. */
  initialScroll: number;
  onScroll(top: number): void;
  recoveries: RecoveryEntry[];
  onRecoveryHandled(pageId: string): void;
  /** The page went to the trash or was deleted while shown (the side peek closes). */
  onGone?(): void;
}

export function PageView(props: PageViewProps) {
  const { pageId, role, initialScroll, onScroll, onGone } = props;
  const [load, setLoad] = useState<Load & { generation: number }>({
    state: 'loading',
    generation: 0,
  });
  const [reveal] = useState<Reveal | null>(() => takeReveal(pageId));
  /** Bumped after Restore: the label cache may not have seen the page in the trash at all. */
  const [reloads, setReloads] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const target = useTarget(pageId);
  // In the trash or deleted while shown (sidebar, another editor): no editor, a notice instead.
  const goneNow = target !== undefined && target.state !== 'live' ? target.state : null;

  // Loads the page; again after it comes back from the trash.
  useEffect(() => {
    if (goneNow) return;
    let cancelled = false;
    void (async () => {
      let next: Load;
      try {
        const tree = await call('blocks.loadTree', { rootId: pageId });
        const props = tree.root.props as { title: string; icon?: string };
        next = { state: 'ready', rows: tree.rows, title: props.title, icon: props.icon };
      } catch (error) {
        const path = await call('pages.path', { id: pageId }).catch(() => null);
        next =
          path && path.state !== 'live'
            ? { state: 'gone', reason: path.state }
            : { state: 'failed', message: errorMessage(error) };
      }
      if (!cancelled) setLoad((current) => ({ ...next, generation: current.generation + 1 }));
    })();
    return () => {
      cancelled = true;
    };
  }, [pageId, goneNow, reloads]);

  // A side peek closes when its page goes away (§9.2).
  useEffect(() => {
    if (goneNow && onGone) onGone();
  }, [goneNow, onGone]);

  const lastScroll = useRef(0);
  const onReady = useCallback(() => {
    const element = scrollRef.current;
    if (!element || initialScroll <= 0) return;
    element.scrollTop = initialScroll;
    // Long pages may still be laying out; try once more.
    window.setTimeout(() => {
      if (Math.abs(element.scrollTop - initialScroll) > 2) element.scrollTop = initialScroll;
    }, 150);
  }, [initialScroll]);

  const scrollTimer = useRef<number | null>(null);
  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    lastScroll.current = element.scrollTop;
    if (scrollTimer.current !== null) return;
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = null;
      onScroll(lastScroll.current);
    }, 200);
  };
  useEffect(
    () => () => {
      if (scrollTimer.current !== null) {
        window.clearTimeout(scrollTimer.current);
        onScroll(lastScroll.current);
      }
    },
    // Report the last position once, when the view goes away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div
      ref={scrollRef}
      className={`${styles.scroll} ${role === 'peek' ? styles.peek : ''}`}
      onScroll={handleScroll}
      data-testid={role === 'main' ? 'main-view' : 'peek-view'}
      data-page-id={pageId}
    >
      <div className={styles.content}>
        {goneNow && (
          <GoneNotice
            reason={goneNow}
            onRestore={() => void restorePage(pageId).then((ok) => ok && setReloads((n) => n + 1))}
          />
        )}
        {!goneNow && load.state === 'loading' && <div className={styles.placeholder}>Loading…</div>}
        {!goneNow && load.state === 'failed' && (
          <div className={styles.notice} role="alert">
            {load.message}
          </div>
        )}
        {!goneNow && load.state === 'gone' && (
          <GoneNotice
            reason={load.reason}
            onRestore={() => void restorePage(pageId).then((ok) => ok && setReloads((n) => n + 1))}
          />
        )}
        {!goneNow && load.state === 'ready' && (
          <>
            <Breadcrumb pageId={pageId} />
            <PageHeader pageId={pageId} title={load.title} icon={load.icon} />
            <RecordProperties pageId={pageId} />
            <PageEditor
              key={`${pageId}:${load.generation}`}
              pageId={pageId}
              rows={load.rows}
              role={role}
              reveal={reveal}
              recovery={props.recoveries.find((r) => r.pageId === pageId) ?? null}
              onRecoveryHandled={() => props.onRecoveryHandled(pageId)}
              onReady={onReady}
            />
            <Backlinks pageId={pageId} />
          </>
        )}
      </div>
    </div>
  );
}

function GoneNotice({ reason, onRestore }: { reason: 'trash' | 'missing'; onRestore(): void }) {
  return (
    <div className={styles.notice} role="status" data-testid="page-gone" data-reason={reason}>
      {reason === 'trash' ? (
        <>
          <span>This page is in the trash.</span>
          <button type="button" onClick={onRestore}>
            Restore
          </button>
        </>
      ) : (
        <span>This page was deleted.</span>
      )}
    </div>
  );
}

function Breadcrumb({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const [path, setPath] = useState<PagePath | null>(null);
  useEffect(() => {
    let cancelled = false;
    void call('pages.path', { id: pageId })
      .then((result) => {
        if (!cancelled) setPath(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);
  if (!path || path.ancestors.length === 0) return <div className={styles.breadcrumb} />;
  return (
    <div className={styles.breadcrumb} data-testid="breadcrumb">
      {path.ancestors.map((page) => (
        <span key={page.id} className={styles.crumb}>
          <button
            type="button"
            onClick={(event) =>
              // A database opens its page at the database.
              page.database
                ? nav.openBlock(page.id, howFromEvent(event))
                : nav.openPage(page.id, howFromEvent(event))
            }
          >
            {page.icon ? `${page.icon} ` : ''}
            {page.title || (page.database ? 'Untitled database' : 'Untitled')}
          </button>
          <span aria-hidden="true">/</span>
        </span>
      ))}
    </div>
  );
}

/** Icon and title: saved through their own operation, never by the parent's editor (§6.5). */
function PageHeader({
  pageId,
  title: storedTitle,
  icon: storedIcon,
}: {
  pageId: string;
  title: string;
  icon: string | undefined;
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
        <button
          type="button"
          className={icon ? styles.icon : styles.addIcon}
          data-testid="page-icon"
          onClick={() => setPicking((p) => !p)}
        >
          {icon ?? 'Add icon'}
        </button>
        {picking && (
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
        placeholder="Untitled"
        value={title}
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
    </header>
  );
}

function Backlinks({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const [links, setLinks] = useState<Backlink[]>([]);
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
    <section className={styles.backlinks} data-testid="backlinks">
      <h2>Linked from {links.length === 1 ? '1 place' : `${links.length} places`}</h2>
      <ul>
        {links.map((link) => (
          <li key={link.sourceId}>
            <button
              type="button"
              data-testid="backlink"
              data-source-id={link.sourceId}
              onClick={(event) => nav.openBlock(link.sourceId, howFromEvent(event))}
            >
              <span className={styles.backlinkPage}>
                {link.pageIcon ?? '📄'} {link.pageTitle || 'Untitled'}
              </span>
              <span className={styles.backlinkText}>{link.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
