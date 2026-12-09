// LaTeX to HTML with KaTeX (MIT), bundled with its fonts, so equations draw offline (PLAN.md P11.5).
// `trust: false` keeps commands that would load anything or add links (\href, \includegraphics)
// out; the output is KaTeX's own markup, built from the source text only.
import katex from 'katex';
import 'katex/dist/katex.min.css';

export interface Rendered {
  html?: string;
  error?: string;
}

const cache = new Map<string, Rendered>();
const CACHE_LIMIT = 2_000;

export function renderTex(source: string, display: boolean): Rendered {
  const key = `${display ? 'd' : 'i'}${source}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let result: Rendered;
  try {
    result = {
      html: katex.renderToString(source, {
        displayMode: display,
        throwOnError: true,
        trust: false,
        strict: 'ignore',
        output: 'htmlAndMathml',
        maxSize: 50,
        maxExpand: 1_000,
      }),
    };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
