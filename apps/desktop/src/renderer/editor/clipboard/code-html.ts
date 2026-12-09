// Code in pasted HTML (PLAN.md P11.3). Sites and apps wrap code their own way: GitHub puts a bare
// <pre> in `div.highlight-source-python`, chat apps put a header ("python", a Copy button) inside
// the <pre> next to `<code class="language-python">`, Markdown previews use `pre > code.language-x`.
// Each <pre> becomes `<pre><code class="language-<id>">` holding only the code, so BlockNote's
// HTML paste makes one code block in a language the editor knows.
import { codeLanguageId } from '@mynote/model';

const CLASS_PATTERNS = [/^(?:language|lang)-(.+)$/, /^highlight-(?:source|text)-(.+)$/];

function languageOf(element: Element): string | null {
  const attr = element.getAttribute('data-language') ?? element.getAttribute('lang');
  if (attr && element.tagName !== 'HTML') return attr;
  for (const token of element.classList) {
    for (const pattern of CLASS_PATTERNS) {
      const match = pattern.exec(token);
      if (match) return match[1]!;
    }
  }
  return null;
}

/** The language a <pre> names: on itself, its <code>, or a wrapper up to three levels out. */
function preLanguage(pre: Element): string {
  const own = [pre, ...pre.querySelectorAll('code, [class*="language-"]')];
  for (const element of own) {
    const found = languageOf(element);
    if (found) return found;
  }
  let parent = pre.parentElement;
  for (let level = 0; parent && level < 3; level += 1, parent = parent.parentElement) {
    const found = languageOf(parent);
    if (found) return found;
  }
  return 'text';
}

/** The HTML with every <pre> rewritten as plain code, or null when it holds no <pre>. */
export function normalizeCodeHtml(html: string): string | null {
  if (!/<pre[\s>]/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const pres = [...doc.querySelectorAll('pre')].filter((pre) => !pre.parentElement?.closest('pre'));
  if (pres.length === 0) return null;
  for (const pre of pres) {
    const code = pre.querySelector('code');
    const source = (code ?? pre).cloneNode(true) as Element;
    source.querySelectorAll('button, clipboard-copy').forEach((node) => node.remove());
    const text = (source.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    const clean = doc.createElement('pre');
    const inner = doc.createElement('code');
    inner.className = `language-${codeLanguageId(preLanguage(pre))}`;
    inner.textContent = text;
    clean.appendChild(inner);
    pre.replaceWith(clean);
  }
  return doc.body.innerHTML;
}

/** HTML for one code block holding `text` (escaped) in the language `name` maps to. */
export function codeBlockHtml(text: string, name: string): string {
  const doc = document.implementation.createHTMLDocument('');
  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  code.className = `language-${codeLanguageId(name)}`;
  code.textContent = text.replace(/\r\n?/g, '\n');
  pre.appendChild(code);
  return pre.outerHTML;
}

const FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]+)(.*)$/;

/**
 * Markdown with each code fence's language rewritten to the editor's id ("js" → "javascript",
 * unknown → "text"), or null when it has no fence with a language. BlockNote draws the block
 * while it reads the Markdown and throws on a language it does not know.
 */
export function normalizeFenceLanguages(markdown: string): string | null {
  let changed = false;
  let open: string | null = null;
  const lines = markdown.split('\n').map((line) => {
    const bare = line.replace(/\r$/, '');
    if (open !== null) {
      // A closing fence: the same character, at least as long, nothing after it.
      const trimmed = bare.trim();
      if (trimmed.length >= open.length && trimmed === open[0]!.repeat(trimmed.length)) open = null;
      return line;
    }
    const match = FENCE.exec(bare);
    if (!match) {
      if (/^ {0,3}(`{3,}|~{3,})\s*$/.test(bare)) open = bare.trim();
      return line;
    }
    open = match[2]!;
    changed = true;
    return `${match[1]}${match[2]}${codeLanguageId(match[3]!)}${match[4]}`;
  });
  return changed ? lines.join('\n') : null;
}
