// Code block languages (PLAN.md P11.3): the ids the editor's highlighter knows, with their names
// and aliases. Notion and Markdown name languages their own way ("TypeScript", "Plain Text",
// "C++", "ts"); stored code keeps the name as given, and the editor gets the id it knows.
// Kept in step with `@blocknote/code-block`'s list by a unit test.

/** `[id, name, aliases]`. */
export const CODE_LANGUAGES: readonly (readonly [string, string, readonly string[]])[] = [
  ['text', 'Plain Text', ['txt', 'plain']],
  ['c', 'C', []],
  ['cpp', 'C++', ['c++']],
  ['css', 'CSS', []],
  ['glsl', 'GLSL', []],
  ['graphql', 'GraphQL', ['gql']],
  ['haml', 'Ruby Haml', []],
  ['html', 'HTML', []],
  ['java', 'Java', []],
  ['javascript', 'JavaScript', ['js']],
  ['json', 'JSON', []],
  ['jsonc', 'JSON with Comments', []],
  ['jsonl', 'JSON Lines', []],
  ['jsx', 'JSX', []],
  ['julia', 'Julia', ['jl']],
  ['less', 'Less', []],
  ['markdown', 'Markdown', ['md']],
  ['mdx', 'MDX', []],
  ['php', 'PHP', []],
  ['postcss', 'PostCSS', []],
  ['pug', 'Pug', ['jade']],
  ['python', 'Python', ['py']],
  ['r', 'R', []],
  ['regexp', 'RegExp', ['regex']],
  ['sass', 'Sass', []],
  ['scss', 'SCSS', []],
  ['shellscript', 'Shell', ['bash', 'sh', 'shell', 'zsh']],
  ['sql', 'SQL', []],
  ['svelte', 'Svelte', []],
  ['typescript', 'TypeScript', ['ts']],
  ['vue', 'Vue', []],
  ['vue-html', 'Vue HTML', []],
  ['wasm', 'WebAssembly', []],
  ['wgsl', 'WGSL', []],
  ['xml', 'XML', []],
  ['yaml', 'YAML', ['yml']],
  ['tsx', 'TSX', ['typescriptreact']],
  ['haskell', 'Haskell', ['hs']],
  ['csharp', 'C#', ['c#', 'cs']],
  ['latex', 'LaTeX', []],
  ['lua', 'Lua', []],
  ['mermaid', 'Mermaid', ['mmd']],
  ['ruby', 'Ruby', ['rb']],
  ['rust', 'Rust', ['rs']],
  ['scala', 'Scala', []],
  ['swift', 'Swift', []],
  ['kotlin', 'Kotlin', ['kt', 'kts']],
  ['objective-c', 'Objective C', ['objc']],
];

const BY_NAME = new Map<string, string>();
for (const [id, name, aliases] of CODE_LANGUAGES) {
  BY_NAME.set(id, id);
  BY_NAME.set(name.toLowerCase(), id);
  for (const alias of aliases) BY_NAME.set(alias.toLowerCase(), id);
}

/** The editor's id for a language name, or the name itself when the editor does not know it. */
export function codeLanguageId(name: string): string {
  return BY_NAME.get(name.trim().toLowerCase()) ?? name;
}
