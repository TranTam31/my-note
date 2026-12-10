// The toggles of find and search (PLAN.md P13.5b): their names and their keys.
import type { FindOptions } from '../../../shared/bridge';

export type FindOption = keyof FindOptions;

/** The toggles' shortcuts while the focus is in a find or search box: Alt+C, Alt+W, Alt+A. */
export function findOptionKey(event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): FindOption | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'c') return 'matchCase';
  if (key === 'w') return 'wholeWord';
  if (key === 'a') return 'matchAccents';
  return null;
}
