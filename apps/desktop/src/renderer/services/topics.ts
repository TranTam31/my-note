// The topic tree as the renderer knows it (PLAN.md P14.6, ARCHITECTURE.md §14.3): loaded once,
// reloaded when the store changes, and changed only through the worker's topic operations.
// Assignments to blocks are editor props (the editor saves them); a page's are a page operation.
import type { Topic, TopicColor } from '@mynote/model';
import { useSyncExternalStore } from 'react';
import { call, errorMessage } from './bridge';
import { notify } from './notices';
import { bumpRevision, subscribeRevision } from './workspace';

export interface TopicState {
  topics: Topic[];
  /** Live blocks and pages carrying each topic directly. */
  uses: Record<string, number>;
  /** False until the first answer from the worker. */
  loaded: boolean;
}

const EMPTY: TopicState = { topics: [], uses: {}, loaded: false };
let state: TopicState = EMPTY;
let wanted = false;
let loading: Promise<void> | null = null;
let again = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Reads the tree and its uses from the worker; one request at a time, the last one wins. */
export function reloadTopics(): Promise<void> {
  wanted = true;
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    do {
      again = false;
      try {
        const list = await call('topics.list', {});
        state = { topics: list.topics, uses: list.uses, loaded: true };
        emit();
      } catch {
        // A locked or closed workspace answers nothing; the next revision asks again.
      }
    } while (again);
    loading = null;
  })();
  return loading;
}

subscribeRevision(() => {
  if (wanted) void reloadTopics();
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!wanted) void reloadTopics();
  return () => listeners.delete(listener);
}

export function useTopicState(): TopicState {
  return useSyncExternalStore(subscribe, () => state);
}

/** The tree, siblings in order; empty until loaded. */
export function useTopics(): Topic[] {
  return useTopicState().topics;
}

/** The tree as last loaded, for code outside React. */
export function currentTopics(): Topic[] {
  return state.topics;
}

async function change<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    const result = await run();
    await reloadTopics();
    return result;
  } catch (error) {
    notify({ message: errorMessage(error), tone: 'error' });
    return null;
  }
}

export function createTopic(input: {
  name: string;
  color?: TopicColor;
  parentId?: string;
}): Promise<Topic | null> {
  return change(() => call('topics.create', input));
}

export function updateTopic(
  id: string,
  update: { name?: string; color?: TopicColor },
): Promise<Topic | null> {
  return change(() => call('topics.update', { id, ...update }));
}

export function moveTopic(
  id: string,
  to: { parentId: string | null; before?: string },
): Promise<Topic[] | null> {
  return change(() => call('topics.move', { id, ...to }));
}

export function deleteTopic(id: string, children: 'lift' | 'delete'): Promise<unknown> {
  return change(() => call('topics.delete', { id, children }));
}

/** A page's topics (a page operation, like its icon). */
export async function setPageTopics(pageId: string, topics: string[]): Promise<boolean> {
  try {
    await call('pages.update', { id: pageId, topics });
    bumpRevision();
    return true;
  } catch (error) {
    notify({ message: errorMessage(error), tone: 'error' });
    return false;
  }
}

// "Topics…" in a page menu opens the picker under that page's title, in the view the menu is in.
type PageTopicsRequest = (pageId: string, role: 'main' | 'peek') => void;
const pageRequests = new Set<PageTopicsRequest>();

/** Asks the page header showing `pageId` in that view to open its topic picker. */
export function requestPageTopics(pageId: string, role: 'main' | 'peek'): void {
  for (const listener of pageRequests) listener(pageId, role);
}

export function onPageTopicsRequest(listener: PageTopicsRequest): () => void {
  pageRequests.add(listener);
  return () => pageRequests.delete(listener);
}
