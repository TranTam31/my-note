// Code block languages (PLAN.md P11.3): the ids the editor's highlighter knows (Shiki's grammar
// names), with their names and aliases. Notion and Markdown name languages their own way
// ("TypeScript", "Plain Text", "C++", "nasm"); stored code keeps the name as given, and the editor
// gets the id it knows. The list covers the languages Notion offers that Shiki has; the editor
// loads each grammar when a block first needs it (`editor/code-language-loaders.ts`, kept in step
// by a unit test). A name outside the list opens as plain text.

/** `[id, name, aliases]`. */
export const CODE_LANGUAGES: readonly (readonly [string, string, readonly string[]])[] = [
  ['text', 'Plain Text', ['txt', 'plain', 'plaintext']],
  ['c', 'C', []],
  ['cpp', 'C++', ['c++', 'arduino']],
  ['css', 'CSS', []],
  ['glsl', 'GLSL', []],
  ['graphql', 'GraphQL', ['gql']],
  ['haml', 'Ruby Haml', []],
  ['html', 'HTML', ['markup']],
  ['java', 'Java', []],
  ['javascript', 'JavaScript', ['js']],
  ['json', 'JSON', []],
  ['jsonc', 'JSON with Comments', []],
  ['jsonl', 'JSON Lines', []],
  ['jsx', 'JSX', ['javascriptreact']],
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
  // Beyond @blocknote/code-block's list: the rest of Notion's languages that Shiki has.
  ['abap', 'ABAP', []],
  ['asm', 'Assembly', ['assembly', 'nasm']],
  ['clojure', 'Clojure', ['clj']],
  ['coffee', 'CoffeeScript', ['coffeescript']],
  ['coq', 'Coq', []],
  ['dart', 'Dart', []],
  ['diff', 'Diff', []],
  ['docker', 'Docker', ['dockerfile']],
  ['elixir', 'Elixir', []],
  ['elm', 'Elm', []],
  ['erlang', 'Erlang', ['erl']],
  ['fsharp', 'F#', ['f#', 'fs']],
  ['fortran-free-form', 'Fortran', ['fortran', 'f90']],
  ['gherkin', 'Gherkin', []],
  ['go', 'Go', ['golang']],
  ['groovy', 'Groovy', []],
  ['hcl', 'HCL', []],
  ['common-lisp', 'Lisp', ['lisp']],
  ['llvm', 'LLVM IR', ['llvm ir']],
  ['make', 'Makefile', ['makefile']],
  ['matlab', 'MATLAB', []],
  ['wolfram', 'Mathematica', ['mathematica']],
  ['nix', 'Nix', []],
  ['ocaml', 'OCaml', []],
  ['pascal', 'Pascal', []],
  ['perl', 'Perl', []],
  ['powershell', 'PowerShell', ['ps1', 'pwsh']],
  ['prolog', 'Prolog', []],
  ['proto', 'Protobuf', ['protobuf']],
  ['purescript', 'PureScript', []],
  ['racket', 'Racket', []],
  ['scheme', 'Scheme', []],
  ['smalltalk', 'Smalltalk', []],
  ['solidity', 'Solidity', []],
  ['toml', 'TOML', []],
  ['vb', 'Visual Basic', ['visual basic', 'vb.net', 'basic']],
  ['verilog', 'Verilog', []],
  ['vhdl', 'VHDL', []],
];

const BY_NAME = new Map<string, string>();
for (const [id, name, aliases] of CODE_LANGUAGES) {
  BY_NAME.set(id, id);
  BY_NAME.set(name.toLowerCase(), id);
  for (const alias of aliases) BY_NAME.set(alias.toLowerCase(), id);
}

/** The editor's id for a language name; plain text (`text`) when the editor does not know it. */
export function codeLanguageId(name: string): string {
  return BY_NAME.get(name.trim().toLowerCase()) ?? 'text';
}

export interface CodeLanguage {
  id: string;
  name: string;
  aliases: readonly string[];
}

/** Whether the editor knows this language id. */
export function isCodeLanguageId(id: string): boolean {
  return BY_ID.has(id);
}

/** The picker's name for a language id ("PowerShell"), or the id itself. */
export function codeLanguageName(id: string): string {
  return BY_ID.get(id)?.name ?? id;
}

const BY_ID = new Map<string, CodeLanguage>(
  CODE_LANGUAGES.map(([id, name, aliases]) => [id, { id, name, aliases }]),
);
const BY_DISPLAY = [...BY_ID.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));

function rank(language: CodeLanguage, query: string): number | null {
  const name = language.name.toLowerCase();
  const keys = [language.id, ...language.aliases.map((a) => a.toLowerCase())];
  if (name === query || keys.includes(query)) return 0;
  if (name.startsWith(query)) return 1;
  if (keys.some((key) => key.startsWith(query))) return 2;
  if (name.split(/[\s/+#.-]+/).some((word) => word.startsWith(query))) return 3;
  if (name.includes(query) || keys.some((key) => key.includes(query))) return 4;
  return null;
}

/**
 * The code block's language list for a search, best match first (exact name, id or alias; then
 * names, ids and aliases starting with it; then a word of the name; then anywhere). With no
 * query: the recent languages first, then every language by name. Ties go to recent languages.
 */
export function matchCodeLanguages(query: string, recent: readonly string[] = []): CodeLanguage[] {
  const recentRank = (id: string) => {
    const index = recent.indexOf(id);
    return index === -1 ? recent.length : index;
  };
  const q = query.trim().toLowerCase();
  if (q === '') {
    const first = recent.flatMap((id) => BY_ID.get(id) ?? []);
    return [...first, ...BY_DISPLAY.filter((language) => !recent.includes(language.id))];
  }
  return BY_DISPLAY.flatMap((language) => {
    const r = rank(language, q);
    return r === null ? [] : [{ language, r }];
  })
    .sort((a, b) => a.r - b.r || recentRank(a.language.id) - recentRank(b.language.id))
    .map(({ language }) => language);
}
