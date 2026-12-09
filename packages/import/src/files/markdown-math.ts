// Math in Markdown (PLAN.md P11.5): `$$…$$` on its own lines is a block equation, `$…$` inside text
// an inline one. marked has no math syntax, so these are two lexer extensions. The inline rule is
// Pandoc's, which keeps prices apart: the opening `$` is not followed by a space, the closing one
// has no space before it and no digit after it ("$5 and $10" stays text).
import type { TokenizerExtension } from 'marked';

export interface MathToken {
  type: 'blockMath' | 'inlineMath';
  raw: string;
  text: string;
}

const BLOCK = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/;
const INLINE_DOUBLE = /^\$\$(?![\s$])([^$]+?)(?<!\s)\$\$/;
const INLINE = /^\$(?![\s$])((?:\\[\s\S]|[^\\$\n])+?)(?<![\s\\])\$(?!\d)/;

export const blockMath: TokenizerExtension = {
  name: 'blockMath',
  level: 'block',
  start: (src) => /^ {0,3}\$\$/m.exec(src)?.index,
  tokenizer: (src) => {
    const match = BLOCK.exec(src);
    if (!match || match[1]!.trim() === '') return undefined;
    return { type: 'blockMath', raw: match[0], text: match[1]!.trim() } satisfies MathToken;
  },
};

export const inlineMath: TokenizerExtension = {
  name: 'inlineMath',
  level: 'inline',
  start: (src) => {
    const index = src.indexOf('$');
    return index < 0 ? undefined : index;
  },
  tokenizer: (src) => {
    const match = INLINE_DOUBLE.exec(src) ?? INLINE.exec(src);
    if (!match) return undefined;
    return { type: 'inlineMath', raw: match[0], text: match[1]!.trim() } satisfies MathToken;
  },
};
