// Code block languages and highlighting (ARCHITECTURE.md §7.4). Shiki with its JavaScript regex
// engine and precompiled grammars, bundled (offline); the picker lists MyNote's languages, which
// cover the ones Notion offers that Shiki has.
import { SyntaxHighlightingExtension } from '@blocknote/core/extensions';
import { CODE_LANGUAGES } from '@mynote/model';
import { createBundledHighlighter } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import { CODE_LANGUAGE_LOADERS } from './code-language-loaders';

/** The code block's language picker: id → name and the names that also find it. */
export const supportedLanguages: Record<string, { name: string; aliases: string[] }> =
  Object.fromEntries(
    CODE_LANGUAGES.map(([id, name, aliases]) => [id, { name, aliases: [id, ...aliases] }]),
  );

const createHighlighter = createBundledHighlighter({
  langs: CODE_LANGUAGE_LOADERS as Parameters<typeof createBundledHighlighter>[0]['langs'],
  themes: {
    'github-dark': () => import('@shikijs/themes/github-dark'),
    'github-light': () => import('@shikijs/themes/github-light'),
  },
  engine: () => createJavaScriptRegexEngine(),
});

/** Highlights code blocks; grammars load when a block first needs one. */
export const codeHighlighter: ReturnType<typeof SyntaxHighlightingExtension> =
  SyntaxHighlightingExtension({
    createHighlighter: () =>
      createHighlighter({ themes: ['github-dark', 'github-light'], langs: [] }),
  });
