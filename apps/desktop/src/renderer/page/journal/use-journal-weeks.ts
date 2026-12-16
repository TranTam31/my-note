// The Mondays of the Journal's stored weeks, for the month button of the read-only views (§14.3).
// Read again when the store changes or weeks are written elsewhere.
import type { JournalWeekProps } from '@mynote/model';
import { useEffect, useState } from 'react';
import { call } from '../../services/bridge';
import { subscribeJournalWeeks } from '../../services/journal-events';
import { getWorkspace, useRevision } from '../../services/workspace';

export function useJournalWeekStarts(): string[] | null {
  const revision = useRevision();
  const [weeks, setWeeks] = useState<string[] | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => subscribeJournalWeeks(() => setAgain((n) => n + 1)), []);
  useEffect(() => {
    const journalId = getWorkspace()?.journalId;
    if (!journalId) return;
    let cancelled = false;
    call('blocks.loadTree', { rootId: journalId }).then(
      (tree) => {
        if (cancelled) return;
        setWeeks(
          tree.rows
            .filter((row) => row.type === 'journalWeek')
            .map((row) => (row.props as JournalWeekProps).weekStart),
        );
      },
      // The list only bounds the month button; without it the view still reads its month.
      () => !cancelled && setWeeks([]),
    );
    return () => {
      cancelled = true;
    };
  }, [revision, again]);
  return weeks;
}
