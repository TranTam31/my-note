// The model's code languages (PLAN.md P11.3) match the editor highlighter's list, so a language
// named by Notion or Markdown opens under an id the editor can colour.
import { CODE_LANGUAGES } from '@mynote/model';
import { describe, expect, it } from 'vitest';
import { codeBlockOptions } from '../../../apps/desktop/node_modules/@blocknote/code-block';

describe('code languages', () => {
  it('list the same ids, names and aliases as @blocknote/code-block', () => {
    const editor = Object.entries(codeBlockOptions.supportedLanguages).map(
      ([id, { name, aliases }]) =>
        [id, name, (aliases ?? []).filter((alias: string) => alias !== id)] as const,
    );
    expect(CODE_LANGUAGES).toEqual(editor);
  });
});
