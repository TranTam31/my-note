// The code languages picked last on this device (UI state, like the sidebar's expansion): the
// picker lists them first and a new code block starts in the latest (PLAN.md P11.3).
import { isCodeLanguageId } from '@mynote/model';

const KEY = 'mynote.codeLanguages';
const KEEP = 5;

/** Languages picked most recently, latest first. */
export function recentCodeLanguages(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string' && isCodeLanguageId(id))
      : [];
  } catch {
    return [];
  }
}

/** The language a new code block starts in: the latest picked, else plain text. */
export function lastCodeLanguage(): string {
  return recentCodeLanguages()[0] ?? 'text';
}

export function rememberCodeLanguage(id: string): void {
  if (!isCodeLanguageId(id)) return;
  const next = [id, ...recentCodeLanguages().filter((other) => other !== id)].slice(0, KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or unavailable: the picker just has no recent languages.
  }
}
