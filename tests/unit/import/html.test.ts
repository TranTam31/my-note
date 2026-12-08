import { describe, expect, it } from 'vitest';
import {
  childElements,
  findAll,
  findFirst,
  hasClass,
  HTML_LIMITS,
  HtmlLimitError,
  parseHtml,
  textOf,
  type HtmlElement,
} from '@mynote/import/files';

describe('HTML parser', () => {
  it('reads the title and body of a Notion-like page', () => {
    const doc =
      parseHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Trang mẫu</title>
      <style>p { color: red }</style></head><body><article id="4306b585" class="page sans">
      <h1 class="page-title">Trang mẫu</h1><div class="page-body"><p class="" dir="auto">Xin <strong>chào</strong></p>
      </div></article></body></html>`);
    expect(doc.title).toBe('Trang mẫu');
    expect(doc.truncated).toBe(false);
    const article = findFirst(doc.body, (e) => e.tag === 'article')!;
    expect(article.attrs.id).toBe('4306b585');
    expect(hasClass(article, 'page')).toBe(true);
    const p = findFirst(doc.body, (e) => e.tag === 'p')!;
    expect(textOf(p)).toBe('Xin chào');
    expect(p.children).toEqual(['Xin ', { tag: 'strong', attrs: {}, children: ['chào'] }]);
  });

  it('drops scripts, styles, frames, objects, SVG and MathML with everything inside them', () => {
    const doc = parseHtml(`<body><p>a</p><script src="https://cdn.example/x.js">alert(1)</script>
      <style>@import url('https://cdn.example/x.css')</style><iframe src="https://example.com"></iframe>
      <noscript><img src="https://tracker.example/x.gif"></noscript><object data="x.swf"></object>
      <embed src="x"><link rel="stylesheet" href="https://cdn.example/y.css"><template><p>t</p></template>
      <svg><text>s</text></svg><span class="katex"><math><mi>E</mi></math><span>E</span></span><!-- note --></body>`);
    const tags = findAll(doc.body, () => true).map((e) => e.tag);
    expect(tags).toEqual(['p', 'span', 'span']);
    expect(textOf(doc.body).replace(/\s+/g, '')).toBe('aE');
  });

  it('keeps attributes as data, never acting on them', () => {
    const doc = parseHtml('<p onclick="alert(1)" data-notion-highlight="red" class="a  b">x</p>');
    const p = childElements(doc.body)[0]!;
    expect(p.attrs).toEqual({ onclick: 'alert(1)', 'data-notion-highlight': 'red', class: 'a  b' });
  });

  it('turns broken markup into a tree as a browser would', () => {
    const doc = parseHtml('<ul><li>one<li>two</ul><p>unclosed <b>bold<p>next');
    const items = findAll(doc.body, (e) => e.tag === 'li').map(textOf);
    expect(items).toEqual(['one', 'two']);
    expect(findAll(doc.body, (e) => e.tag === 'p').map(textOf)).toEqual(['unclosed bold', 'next']);
  });

  it('decodes entities', () => {
    expect(textOf(parseHtml('<p>Block &amp; export &lt;3 &nbsp;&#x1F9EA;</p>').body)).toBe(
      'Block & export <3  🧪',
    );
  });

  it('survives nesting far deeper than the limit, leaving the deep part out', () => {
    const depth = 5_000;
    const doc = parseHtml(`${'<div>'.repeat(depth)}deep${'</div>'.repeat(depth)}<p>after</p>`);
    expect(doc.truncated).toBe(true);
    let levels = 0;
    let current: HtmlElement | undefined = doc.body;
    while (current) {
      levels++;
      current = childElements(current).find((e) => e.tag === 'div');
    }
    expect(levels).toBeLessThanOrEqual(HTML_LIMITS.maxDepth);
    expect(textOf(doc.body)).toContain('after');
  });

  it('stops at the node limit', () => {
    const doc = parseHtml('<p>x</p>'.repeat(100), { ...HTML_LIMITS, maxNodes: 10 });
    expect(doc.truncated).toBe(true);
    expect(findAll(doc.body, (e) => e.tag === 'p').length).toBeLessThanOrEqual(10);
  });

  it('refuses a file over the size limit', () => {
    expect(() => parseHtml('<p>x</p>'.repeat(20), { ...HTML_LIMITS, maxChars: 100 })).toThrow(
      HtmlLimitError,
    );
  });

  it('gives an empty body for an empty file', () => {
    const doc = parseHtml('');
    expect(doc.title).toBe('');
    expect(doc.body.children).toEqual([]);
  });
});
