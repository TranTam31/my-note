// Collected terms outside the collect card (ARCHITECTURE.md §14.6, PLAN.md P15.6): a page's chip
// row, the chip menu (status, Remove from this page, Delete term with Undo) and the term view's
// edits. Every change bumps the workspace revision, so chip rows and term views read again.
import { useEffect, useState } from 'react';
import type { PageTerm, TermStatus } from '../../shared/bridge';
import { call, errorMessage } from './bridge';
import { nav, type OpenHow } from './navigation';
import { notify } from './notices';
import { bumpRevision, useRevision } from './workspace';

export const TERM_STATUSES: readonly { value: TermStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'learning', label: 'Learning' },
  { value: 'known', label: 'Known' },
];

/** The terms met on a page, in the order collected there; read again on every revision. */
export function usePageTerms(pageId: string, enabled: boolean): PageTerm[] {
  const revision = useRevision();
  const [terms, setTerms] = useState<{ pageId: string; list: PageTerm[] }>({
    pageId,
    list: [],
  });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void call('terms.forPage', { pageId })
      .then((list) => {
        if (!cancelled) setTerms({ pageId, list });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageId, enabled, revision]);
  return enabled && terms.pageId === pageId ? terms.list : [];
}

/** Opens a term like a database record: the side peek unless the event asks for a tab. */
export function openTerm(id: string, how: OpenHow = 'peek'): void {
  nav.openPage(id, how);
}

function report(error: unknown): void {
  notify({ message: errorMessage(error), tone: 'error' });
}

/** Changes a term's meaning, phrase or status. False (with a notice) when it was refused. */
export async function updateTerm(
  id: string,
  change: { meaning?: string; phrase?: string; status?: TermStatus },
): Promise<boolean> {
  try {
    await call('terms.update', { id, ...change });
    bumpRevision();
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/** Takes this page's places off the term (deleted with them when nothing else is left). */
export async function removeTermFromPage(id: string, pageId: string): Promise<void> {
  try {
    const { deleted } = await call('terms.removeFromPage', { id, pageId });
    bumpRevision();
    if (deleted) {
      notify({
        message: 'Term deleted: it had no other place, meaning or note.',
        action: { label: 'Undo', run: () => void restoreTerm(id) },
      });
    }
  } catch (error) {
    report(error);
  }
}

/** Brings a deleted term back (Undo). False (with a notice) when it was refused. */
export async function restoreTerm(id: string): Promise<boolean> {
  try {
    await call('terms.restore', { id });
    bumpRevision();
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/** Deletes a term with its note, with an Undo notice. */
export async function deleteTerm(id: string): Promise<void> {
  try {
    await call('terms.delete', { id });
    bumpRevision();
    notify({
      message: 'Term deleted.',
      action: { label: 'Undo', run: () => void restoreTerm(id) },
    });
  } catch (error) {
    report(error);
  }
}
