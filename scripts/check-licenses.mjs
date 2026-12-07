// License check (ARCHITECTURE.md §1 goal 8): every dependency must carry a permissive or
// weak-copyleft license. Fails on anything else, and on anything with no declared license.
import { execSync } from 'node:child_process';

/** Licenses MyNote can redistribute freely. */
const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'MPL-2.0',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Unlicense',
]);

/**
 * Build tools that are never shipped in the app and so need not meet the redistribution rule.
 * Each entry says why. The check fails if one of them shows up among production dependencies.
 */
const BUILD_ONLY = new Map([
  ['caniuse-lite', 'browser support data read by build tools (CC-BY-4.0)'],
  ['argparse', 'command-line parsing inside js-yaml, used by build tools (Python-2.0)'],
  ['truncate-utf8-bytes', 'file-name helper inside electron-builder (WTFPL)'],
  ['sanitize-filename', 'file-name helper inside electron-builder (WTFPL OR ISC)'],
  ['utf8-byte-length', 'file-name helper inside electron-builder (WTFPL OR MIT)'],
]);

function list(prod) {
  const output = execSync(`pnpm licenses list --json${prod ? ' --prod' : ''}`, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(output);
}

/** Evaluates an SPDX expression such as `(MIT OR Apache-2.0)` or `MIT AND BSD-3-Clause`. */
export function isAllowed(expression) {
  const text = expression.trim().replace(/^\((.*)\)$/, '$1');
  if (/\bOR\b/.test(text)) return text.split(/\s+OR\s+/).some(isAllowed);
  if (/\bAND\b/.test(text)) return text.split(/\s+AND\s+/).every(isAllowed);
  return ALLOWED.has(text.replace(/^\(|\)$/g, ''));
}

const problems = [];
const exceptionsUsed = new Set();

for (const [license, packages] of Object.entries(list(false))) {
  if (isAllowed(license)) continue;
  for (const pkg of packages) {
    if (BUILD_ONLY.has(pkg.name)) {
      exceptionsUsed.add(pkg.name);
      continue;
    }
    problems.push(`${pkg.name}@${pkg.versions.join(',')}: ${license}`);
  }
}

for (const packages of Object.values(list(true))) {
  for (const pkg of packages) {
    if (BUILD_ONLY.has(pkg.name)) {
      problems.push(`${pkg.name} is listed as build-only but is a production dependency`);
    }
  }
}

if (problems.length > 0) {
  console.error('License check failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.warn(
  `License check passed. Build-only exceptions in use: ${[...exceptionsUsed].sort().join(', ') || 'none'}.`,
);
