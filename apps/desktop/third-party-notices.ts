// Third-party notices (PLAN.md P10.4): the license of every package whose code ships in the app,
// taken from what the bundles actually contain, not from package.json. Each electron-vite target
// (main, preload, renderer) records the packages in its bundle; after each target is written, all
// records found so far are merged with the runtime dependency (the native SQLite driver, which is
// not bundled) into out/THIRD-PARTY-NOTICES.txt. The last target to finish writes the full file.
// Electron's and Chromium's own notices are added by electron-builder (LICENSE.electron.txt,
// LICENSES.chromium.html).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import type { Plugin } from 'vite';

export interface PackageNotice {
  name: string;
  version: string;
  license: string;
  /** The package's license and notice files, joined; empty when it ships none. */
  text: string;
  /** The author from package.json, named when the package ships no license file. */
  author: string;
}

const RECORD = 'third-party.json';
const NOTICES = 'THIRD-PARTY-NOTICES.txt';
/** Runtime dependencies that ship as they are instead of inside a bundle. */
const RUNTIME = ['better-sqlite3-multiple-ciphers'];
/**
 * Code inside a runtime dependency that its own license file does not name. The driver compiles in
 * SQLite3 Multiple Ciphers (MIT, per its source header) and SQLite (public domain).
 */
const EMBEDDED: Record<string, string> = {
  'better-sqlite3-multiple-ciphers': [
    'Includes SQLite3 Multiple Ciphers, Copyright (c) 2006-2026 Ulrich Telle, MIT License',
    '(https://github.com/utelle/SQLite3MultipleCiphers), and SQLite, which is in the public domain',
    '(https://sqlite.org/copyright.html).',
  ].join('\n'),
};

/**
 * The folder of the npm package a bundled module comes from, or null for MyNote's own code.
 * pnpm paths end in `node_modules/<name>` or `node_modules/@scope/<name>` after the store folder.
 */
export function packageRootOf(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/, '').split('?')[0]!.replaceAll('/', sep);
  const marker = `${sep}node_modules${sep}`;
  const at = path.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = path.slice(at + marker.length).split(sep);
  const parts = rest[0]?.startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1);
  if (parts.length === 0 || parts.some((p) => !p) || parts[0] === '.pnpm') return null;
  return path.slice(0, at + marker.length) + parts.join(sep);
}

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

/** Reads a package's name, version, license and license texts. */
export function readNotice(root: string): PackageNotice {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string | { type: string };
    author?: string | { name: string };
  };
  const license = typeof pkg.license === 'object' ? pkg.license.type : (pkg.license ?? 'unknown');
  const files = readdirSync(root)
    .filter((f) => LICENSE_FILE.test(f))
    .sort();
  const text = files.map((f) => readFileSync(join(root, f), 'utf8').trim()).join('\n\n');
  const author = typeof pkg.author === 'object' ? pkg.author.name : (pkg.author ?? '');
  return { name: pkg.name, version: pkg.version, license, text, author };
}

/** For a package that ships no license file: its author and where the license text is. */
function missingText(n: PackageNotice): string {
  return [
    `The package ships no license file. Its package.json declares ${n.license}${n.author ? ` and names ${n.author} as the author` : ''}.`,
    `License text: https://spdx.org/licenses/${n.license}.html`,
  ].join('\n');
}

/** The notices file: one section per package, sorted by name. */
export function formatNotices(notices: PackageNotice[]): string {
  const sorted = [...notices].sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  const rule = '-'.repeat(78);
  const sections = sorted.map((n) =>
    [
      rule,
      `${n.name} ${n.version}`,
      `License: ${n.license}`,
      '',
      n.text || missingText(n),
      ...(EMBEDDED[n.name] ? ['', EMBEDDED[n.name]!] : []),
    ].join('\n'),
  );
  return [
    'MyNote includes the following third-party software.',
    'Electron and Chromium notices are in LICENSE.electron.txt and LICENSES.chromium.html.',
    '',
    ...sections,
    '',
  ].join('\n');
}

/** Records the packages bundled into this target and refreshes the merged notices file. */
export function thirdPartyNotices(): Plugin {
  let outDir = '';
  return {
    name: 'mynote-third-party-notices',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    generateBundle() {
      const roots = new Set<string>();
      for (const id of this.getModuleIds()) {
        const root = packageRootOf(id);
        if (root && existsSync(join(root, 'package.json'))) roots.add(root);
      }
      const notices = [...roots].map(readNotice).filter((n) => !n.name.startsWith('@mynote/'));
      this.emitFile({ type: 'asset', fileName: RECORD, source: JSON.stringify(notices) });
    },
    closeBundle() {
      const out = dirname(outDir);
      const byKey = new Map<string, PackageNotice>();
      for (const target of readdirSync(out, { withFileTypes: true })) {
        const record = join(out, target.name, RECORD);
        if (!target.isDirectory() || !existsSync(record)) continue;
        for (const n of JSON.parse(readFileSync(record, 'utf8')) as PackageNotice[]) {
          byKey.set(`${n.name}@${n.version}`, n);
        }
      }
      for (const name of RUNTIME) {
        const n = readNotice(join(import.meta.dirname, 'node_modules', name));
        byKey.set(`${n.name}@${n.version}`, n);
      }
      writeFileSync(join(out, NOTICES), formatNotices([...byKey.values()]));
    },
  };
}
