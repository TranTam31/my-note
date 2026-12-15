// Loads the Journal's Edited pages (ARCHITECTURE.md §14.3) for the days the view shows, while the
// switch is on: again when the workspace changes (a page operation), when the window comes back
// into focus, and every few seconds, so edits in other pages and in the side peek show up.
import { addDays, daysBetween, localDate } from '@mynote/model';
import { useEffect } from 'react';
import { request } from '../../services/bridge';
import { setEditedDays, useEditedPagesOn } from '../../services/edited-pages';
import { useRevision } from '../../services/workspace';

const REFRESH_MS = 10_000;
/** The store reads at most this many days at once (`EDITED_PAGES_MAX_DAYS`). */
const MAX_DAYS = 3_700;

/** `oldestWeek`: the Monday of the oldest week shown, or null while the weeks load. */
export function useEditedPages(oldestWeek: string | null): void {
  const on = useEditedPagesOn();
  const revision = useRevision();
  useEffect(() => {
    if (!on || oldestWeek === null) return;
    let cancelled = false;
    const refresh = () => {
      const to = addDays(localDate(new Date()), 6);
      const from = daysBetween(oldestWeek, to) > MAX_DAYS ? addDays(to, -MAX_DAYS) : oldestWeek;
      void request('journal.editedPages', { from, to }).then((result) => {
        if (!cancelled && result.ok) setEditedDays(result.value);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [on, oldestWeek, revision]);
}
