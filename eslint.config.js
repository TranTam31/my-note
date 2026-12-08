import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const react = ['react', 'react-dom', 'react/*', 'react-dom/*', '@blocknote/*', '@mantine/*'];
const sqlite = [
  'better-sqlite3',
  'better-sqlite3-multiple-ciphers',
  'drizzle-orm',
  'drizzle-orm/*',
  'node:sqlite',
];
const electron = ['electron'];

/** Builds a no-restricted-imports rule from forbidden module patterns (ARCHITECTURE.md §4.2). */
const forbid = (message, groups, extra = []) => [
  'error',
  { patterns: [{ group: groups, message }, ...extra] },
];

/** What every renderer file may not import: Node, Electron, SQLite, and store values. */
const rendererImports = {
  paths: [
    {
      name: '@mynote/store',
      message: 'The renderer imports only types from packages/store.',
      allowTypeImports: true,
    },
  ],
  patterns: [
    {
      group: [...sqlite, ...electron, 'node:*', 'fs', 'path', 'child_process', 'worker_threads'],
      message: 'The renderer is sandboxed: no Node, Electron or SQLite modules.',
    },
    {
      group: ['@mynote/import/files'],
      message: 'The file importers use Node; they run in the data worker, not the renderer.',
    },
  ],
};

/**
 * Renderer folders import one way (docs/UI-REDESIGN.md §2.3). For each folder, the top-level
 * renderer folders it may not import from; `except` lists subfolders that stay allowed.
 * Only main.tsx imports shell/.
 */
const rendererLayers = [
  { folder: 'ui', forbidden: ['services', 'editor', 'blocks', 'page', 'dialogs', 'shell'] },
  {
    folder: 'services',
    forbidden: ['blocks', 'page', 'dialogs', 'shell', 'editor'],
    except: ['editor/saving'],
  },
  { folder: 'editor', forbidden: ['page', 'shell'] },
  { folder: 'blocks', forbidden: ['page', 'shell'] },
  { folder: 'dialogs', forbidden: ['page', 'shell'] },
  { folder: 'page', forbidden: ['shell'] },
];

/** One config per folder depth, so `../` counts reach exactly the renderer's top level. */
const layerConfigs = rendererLayers.flatMap(({ folder, forbidden, except = [] }) =>
  [1, 2, 3].map((depth) => {
    const up = String.raw`(?:\.\./){${depth}}`;
    const allowed = except.map((path) => `(?!${path}(?:/|$))`).join('');
    return {
      files: [`apps/desktop/src/renderer/${folder}/${'*/'.repeat(depth - 1)}*.{ts,tsx}`],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            ...rendererImports,
            patterns: [
              ...rendererImports.patterns,
              {
                regex: `^${up}${allowed}(?:${forbidden.join('|')})(?:/|$)`,
                message: `${folder}/ may not import from ${forbidden.join(', ')}${except.length ? ` (except ${except.join(', ')})` : ''}: see docs/UI-REDESIGN.md §2.3.`,
              },
            ],
          },
        ],
      },
    };
  }),
);

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/out/**',
      '**/dist/**',
      '**/release/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      'design/**',
      '.tmp/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },

  // Package boundaries (§4.2), enforced by lint rather than convention.
  {
    files: ['packages/model/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid('packages/model has no React, no SQLite and no Electron.', [
        ...react,
        ...sqlite,
        ...electron,
        '@mynote/store',
        '@mynote/import',
      ]),
    },
  },
  {
    files: ['packages/store/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid('packages/store has no React and no Electron.', [
        ...react,
        ...electron,
      ]),
    },
  },
  {
    files: ['packages/import/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid('packages/import has no React and no Electron.', [
        ...react,
        ...electron,
      ]),
    },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}', 'apps/desktop/src/shared/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': ['error', rendererImports],
    },
  },
  ...layerConfigs,
  {
    files: ['apps/desktop/src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': forbid('The sandboxed preload may import only electron.', [
        ...react,
        ...sqlite,
        'node:*',
        '@mynote/*',
      ]),
    },
  },
);
