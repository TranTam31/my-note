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
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@mynote/store',
              message: 'The renderer imports only types from packages/store.',
              allowTypeImports: true,
            },
          ],
          patterns: [
            {
              group: [
                ...sqlite,
                ...electron,
                'node:*',
                'fs',
                'path',
                'child_process',
                'worker_threads',
              ],
              message: 'The renderer is sandboxed: no Node, Electron or SQLite modules.',
            },
          ],
        },
      ],
    },
  },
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
