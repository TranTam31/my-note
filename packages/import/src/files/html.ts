// Tolerant HTML parsing for imported files (ARCHITECTURE.md §11.2). parse5 parses like a
// browser, so broken markup still gives a tree; the tree is copied into plain read-only objects
// and never rendered or serialized back. Active and embedded content (scripts, styles, frames,
// objects, SVG and MathML) is dropped while copying, comments too.
import { parse, type DefaultTreeAdapterTypes } from 'parse5';

type P5Node = DefaultTreeAdapterTypes.Node;
type P5Element = DefaultTreeAdapterTypes.Element;

export const HTML_LIMITS = {
  /** Characters in one file. Larger files are refused. */
  maxChars: 64 * 1024 * 1024,
  /** Elements and text nodes kept. Past it, the rest of the file is left out. */
  maxNodes: 1_000_000,
  /** Element nesting. Deeper elements are left out. */
  maxDepth: 256,
};

export type HtmlLimits = typeof HTML_LIMITS;

export interface HtmlElement {
  /** Lowercase tag name. */
  readonly tag: string;
  /** Attributes by lowercase name; the first one wins when a name repeats. */
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly HtmlNode[];
}

/** An element, or a text node as a string. */
export type HtmlNode = HtmlElement | string;

export interface HtmlDocument {
  /** The `<title>` text, trimmed. */
  readonly title: string;
  readonly body: HtmlElement;
  /** Part of the file was left out (`maxNodes` or `maxDepth`). */
  readonly truncated: boolean;
}

export class HtmlLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HtmlLimitError';
  }
}

/** Elements whose whole subtree is dropped. */
const DROPPED = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'svg',
  'math',
  'canvas',
]);

const isElement = (node: P5Node): node is P5Element => 'tagName' in node;

/** Parses a whole HTML document. Throws `HtmlLimitError` only for a file over `maxChars`. */
export function parseHtml(html: string, limits: HtmlLimits = HTML_LIMITS): HtmlDocument {
  if (html.length > limits.maxChars) {
    throw new HtmlLimitError(`The file is larger than ${limits.maxChars} characters.`);
  }
  const document = parse(html);
  const htmlElement = document.childNodes.find(isElement);
  const head = htmlElement?.childNodes.find((n) => isElement(n) && n.tagName === 'head');
  const body = htmlElement?.childNodes.find((n) => isElement(n) && n.tagName === 'body');

  let nodes = 0;
  let truncated = false;

  // Copies a parse5 subtree without recursion, so deep nesting cannot overflow the stack.
  const copy = (root: P5Element): HtmlElement => {
    const out: HtmlElement = { tag: root.tagName, attrs: attrsOf(root), children: [] };
    const stack: { from: P5Element; to: HtmlNode[]; depth: number }[] = [
      { from: root, to: out.children as HtmlNode[], depth: 1 },
    ];
    while (stack.length > 0) {
      const { from, to, depth } = stack.pop()!;
      for (const child of from.childNodes) {
        if (nodes >= limits.maxNodes) {
          truncated = true;
          break;
        }
        if (child.nodeName === '#text') {
          const value = (child as DefaultTreeAdapterTypes.TextNode).value;
          const last = to[to.length - 1];
          if (typeof last === 'string') to[to.length - 1] = last + value;
          else {
            to.push(value);
            nodes++;
          }
          continue;
        }
        if (!isElement(child) || DROPPED.has(child.tagName)) continue;
        if (depth >= limits.maxDepth) {
          truncated = true;
          continue;
        }
        const element: HtmlElement = { tag: child.tagName, attrs: attrsOf(child), children: [] };
        to.push(element);
        nodes++;
        stack.push({ from: child, to: element.children as HtmlNode[], depth: depth + 1 });
      }
    }
    return out;
  };

  const titleElement =
    head && isElement(head)
      ? head.childNodes.find((n) => isElement(n) && n.tagName === 'title')
      : undefined;
  const title = titleElement && isElement(titleElement) ? textOf(copy(titleElement)).trim() : '';
  const bodyCopy = body && isElement(body) ? copy(body) : { tag: 'body', attrs: {}, children: [] };
  return { title, body: bodyCopy, truncated };
}

function attrsOf(element: P5Element): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const { name, value } of element.attrs) {
    if (!Object.hasOwn(attrs, name)) attrs[name] = value;
  }
  return attrs;
}

/** All text under a node, in document order. */
export function textOf(node: HtmlNode): string {
  if (typeof node === 'string') return node;
  let text = '';
  const stack: HtmlNode[] = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (typeof current === 'string') text += current;
    else for (let i = current.children.length - 1; i >= 0; i--) stack.push(current.children[i]!);
  }
  return text;
}

/** The element's classes. */
export function classesOf(element: HtmlElement): string[] {
  return (element.attrs.class ?? '').split(/\s+/).filter(Boolean);
}

export function hasClass(element: HtmlElement, name: string): boolean {
  return classesOf(element).includes(name);
}

/** Elements under `root` (not `root` itself) that match, in document order. */
export function findAll(
  root: HtmlElement,
  match: (element: HtmlElement) => boolean,
): HtmlElement[] {
  const found: HtmlElement[] = [];
  const stack: HtmlNode[] = [...root.children].reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (typeof current === 'string') continue;
    if (match(current)) found.push(current);
    for (let i = current.children.length - 1; i >= 0; i--) stack.push(current.children[i]!);
  }
  return found;
}

/** The first element under `root` that matches, in document order. */
export function findFirst(
  root: HtmlElement,
  match: (element: HtmlElement) => boolean,
): HtmlElement | undefined {
  const stack: HtmlNode[] = [...root.children].reverse();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (typeof current === 'string') continue;
    if (match(current)) return current;
    for (let i = current.children.length - 1; i >= 0; i--) stack.push(current.children[i]!);
  }
  return undefined;
}

/** The element's child elements, without text. */
export function childElements(element: HtmlElement): HtmlElement[] {
  return element.children.filter((child): child is HtmlElement => typeof child !== 'string');
}
