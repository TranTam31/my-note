// Third-party notices (PLAN.md P10.4): which package a bundled module belongs to, and what the
// notices file says for each package, including one that ships no license file.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatNotices,
  packageRootOf,
  readNotice,
} from '../../../apps/desktop/third-party-notices';
import { makeTempDir } from '../../helpers/temp-dir';

const store = join('C:', 'repo', 'node_modules', '.pnpm');

describe('packageRootOf', () => {
  it('finds plain and scoped packages inside the pnpm store', () => {
    const plain = join(store, 'zod@4.6.7', 'node_modules', 'zod', 'v4', 'core', 'api.js');
    expect(packageRootOf(plain)).toBe(join(store, 'zod@4.6.7', 'node_modules', 'zod'));
    const scoped = join(
      store,
      '@blocknote+core@0.57.0',
      'node_modules',
      '@blocknote',
      'core',
      'dist',
      'x.js',
    );
    expect(packageRootOf(scoped)).toBe(
      join(store, '@blocknote+core@0.57.0', 'node_modules', '@blocknote', 'core'),
    );
    // Forward slashes and a query, as Vite writes some module IDs.
    expect(packageRootOf('/repo/node_modules/react/index.js?commonjs-exports')).toBe(
      join('/repo/node_modules/react'),
    );
  });

  it("returns null for MyNote's own code and virtual modules", () => {
    expect(packageRootOf(join('C:', 'repo', 'packages', 'model', 'src', 'index.ts'))).toBeNull();
    expect(packageRootOf('\0vite/preload-helper.js')).toBeNull();
    expect(packageRootOf(join('C:', 'repo', 'node_modules', '.pnpm'))).toBeNull();
  });
});

describe('notices', () => {
  let cleanup: (() => void) | null = null;
  afterEach(() => cleanup?.());

  function fakePackage(files: Record<string, string>): string {
    const temp = makeTempDir('mynote-notices-');
    cleanup = temp.cleanup;
    mkdirSync(temp.dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(temp.dir, name), text);
    return temp.dir;
  }

  it('reads the license files and lists packages by name', () => {
    const root = fakePackage({
      'package.json': JSON.stringify({ name: 'zeta', version: '1.0.0', license: 'MPL-2.0' }),
      'LICENSE.md': 'Mozilla Public License Version 2.0',
      NOTICE: 'Copyright Zeta authors',
      'README.md': 'not a license',
    });
    const zeta = readNotice(root);
    expect(zeta).toMatchObject({ name: 'zeta', license: 'MPL-2.0' });
    expect(zeta.text).toBe('Mozilla Public License Version 2.0\n\nCopyright Zeta authors');

    const text = formatNotices([
      zeta,
      { name: 'alpha', version: '2.0.0', license: 'MIT', text: 'MIT text', author: '' },
    ]);
    expect(text.indexOf('alpha 2.0.0')).toBeLessThan(text.indexOf('zeta 1.0.0'));
    expect(text).toContain('License: MPL-2.0\n\nMozilla Public License Version 2.0');
    expect(text).not.toContain('not a license');
  });

  it('names the author and the license text when a package ships no license file', () => {
    const root = fakePackage({
      'package.json': JSON.stringify({
        name: 'bare',
        version: '0.1.0',
        license: 'Apache-2.0',
        author: { name: 'Bare Team' },
      }),
    });
    const text = formatNotices([readNotice(root)]);
    expect(text).toContain('declares Apache-2.0 and names Bare Team as the author');
    expect(text).toContain('https://spdx.org/licenses/Apache-2.0.html');
  });

  it('adds what the SQLite driver compiles in', () => {
    const text = formatNotices([
      {
        name: 'better-sqlite3-multiple-ciphers',
        version: '13.2.0',
        license: 'MIT',
        text: 'MIT',
        author: '',
      },
    ]);
    expect(text).toContain('SQLite3 Multiple Ciphers');
    expect(text).toContain('public domain');
  });
});
