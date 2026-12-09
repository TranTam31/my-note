// The model's code languages (PLAN.md P11.3) each have a grammar the editor can load, so every
// language a block opens under can be highlighted, and the picker never meets an id it lacks.
// The picker's search ranks what a few letters mean first, and pasted Markdown fences are
// rewritten to ids the editor knows.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CODE_LANGUAGES, codeLanguageId, matchCodeLanguages } from '@mynote/model';
import { describe, expect, it } from 'vitest';
import { normalizeFenceLanguages } from '../../../apps/desktop/src/renderer/editor/clipboard/code-html';
import { CODE_LANGUAGE_LOADERS } from '../../../apps/desktop/src/renderer/editor/code-language-loaders';

const grammars = join(process.cwd(), 'apps/desktop/node_modules/@shikijs/langs-precompiled/dist');
const ids = (query: string, recent: string[] = []) =>
  matchCodeLanguages(query, recent).map((language) => language.id);

describe('code languages', () => {
  it('have one loader per language, plain text aside, each naming a Shiki grammar', () => {
    const all = CODE_LANGUAGES.map(([id]) => id).filter((id) => id !== 'text');
    expect(Object.keys(CODE_LANGUAGE_LOADERS).sort()).toEqual([...all].sort());
    for (const id of all) expect(existsSync(join(grammars, `${id}.mjs`)), id).toBe(true);
  });

  it('give each id, name and alias to one language only', () => {
    const seen = new Map<string, string>();
    for (const [id, name, aliases] of CODE_LANGUAGES) {
      for (const key of new Set([id, name.toLowerCase(), ...aliases.map((a) => a.toLowerCase())])) {
        expect(seen.get(key), key).toBeUndefined();
        seen.set(key, id);
      }
    }
    expect(codeLanguageId('PowerShell')).toBe('powershell');
  });
});

describe('language search', () => {
  it('lists recent languages first, then every language by name, with no query', () => {
    const list = ids('', ['python', 'powershell']);
    expect(list.slice(0, 2)).toEqual(['python', 'powershell']);
    expect(list).toHaveLength(CODE_LANGUAGES.length);
    expect(list[2]).toBe('abap');
  });

  it('ranks exact names and aliases, then prefixes, then words, then anywhere', () => {
    expect(ids('pow')[0]).toBe('powershell');
    expect(ids('ts')[0]).toBe('typescript');
    expect(ids('js')[0]).toBe('javascript');
    expect(ids('c')[0]).toBe('c');
    expect(ids('c++')[0]).toBe('cpp');
    expect(ids('sh')[0]).toBe('shellscript');
    expect(ids('java').slice(0, 2)).toEqual(['java', 'javascript']);
    // A word inside the name: "Plain Text", "Objective C".
    expect(ids('text')[0]).toBe('text');
    expect(ids('Objective')).toEqual(['objective-c']);
    expect(ids('zzz')).toEqual([]);
  });

  it('breaks ties in favour of recent languages', () => {
    expect(ids('py')[0]).toBe('python');
    expect(ids('p', ['purescript'])[0]).toBe('purescript');
  });
});

describe('pasted Markdown fences', () => {
  it('rewrite opening fence languages to the editor ids, leaving the code alone', () => {
    expect(normalizeFenceLanguages('```js\nlet a = 1;\n```')).toBe(
      '```javascript\nlet a = 1;\n```',
    );
    expect(normalizeFenceLanguages('~~~agda\ndata N\n~~~')).toBe('~~~text\ndata N\n~~~');
    // A fence line inside code is code, not a new fence.
    expect(normalizeFenceLanguages('````md\n```js\nx\n```\n````')).toBe(
      '````markdown\n```js\nx\n```\n````',
    );
    expect(normalizeFenceLanguages('```py title="a.py"\nx\n```')).toBe(
      '```python title="a.py"\nx\n```',
    );
  });

  it('change nothing without a fence that names a language', () => {
    expect(normalizeFenceLanguages('```\nplain\n```')).toBeNull();
    expect(normalizeFenceLanguages('just text')).toBeNull();
  });
});
