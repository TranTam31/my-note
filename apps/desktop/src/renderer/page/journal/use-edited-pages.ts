// Loads the Journal's Edited pages (ARCHITECTURE.md §14.3) for the week the view shows, while the
// switch is on: again when the workspace changes (a page operation), when the window comes back
// into focus, and every few seconds, so edits in other pages and in the side peek show up.
import { addDays } from '@mynote/model';
import { useEffect } from 'react';
import { request } from '../../services/bridge';
import { setEditedDays, useEditedPagesOn } from '../../services/edited-pages';
import { useRevision } from '../../services/workspace';

const REFRESH_MS = 10_000;

/** `weekStart`: the Monday of the week shown, or null while the weeks load. */
export function useEditedPages(weekStart: string | null): void {
  const on = useEditedPagesOn();
  const revision = useRevision();
  useEffect(() => {
    if (!on || weekStart === null) return;
    let cancelled = false;
    const refresh = () => {
      void request('journal.editedPages', { from: weekStart, to: addDays(weekStart, 6) }).then(
        (result) => {
          if (!cancelled && result.ok) setEditedDays(result.value);
        },
      );
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [on, weekStart, revision]);
}
