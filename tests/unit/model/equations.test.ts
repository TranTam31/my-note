// Block and inline equations in the model (PLAN.md P11.5): stored shapes, editor codecs, search
// text and Markdown.
import {
  blockTypes,
  decodeInline,
  encodeEditorBlock,
  encodeInline,
  inlineSchema,
  richTextToMarkdown,
  richTextToPlain,
  rowToEditorBlock,
  type BlockRow,
  type Inline,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEX = '\\frac{a}{b} + \\sqrt{x}';

describe('block equations', () => {
  it('store the source as one unstyled run and give it back to the editor', () => {
    const block = {
      id: uuid(1),
      type: 'equation',
      props: {},
      content: [
        { type: 'text', text: '\\frac{a}', styles: {} },
        { type: 'text', text: '{b} + \\sqrt{x}', styles: {} },
      ],
      children: [],
    };
    const encoded = encodeEditorBlock(blockTypes, block, null);
    expect(encoded).toMatchObject({
      type: 'equation',
      props: {},
      content: [{ type: 'text', text: TEX, styles: {} }],
    });
    const definition = blockTypes.get('equation')!;
    expect(definition.content!.safeParse(encoded.content).success).toBe(true);
    const row: BlockRow = {
      id: block.id,
      type: 'equation',
      parentId: uuid(0),
      sortKey: 'a0',
      content: encoded.content,
      props: encoded.props,
    };
    expect(rowToEditorBlock(blockTypes, { row, children: [] })).toEqual({
      ...block,
      content: [{ type: 'text', text: TEX, styles: {} }],
    });
  });

  it('are searchable by their source, hold no blocks and write Markdown between $$', () => {
    const definition = blockTypes.get('equation')!;
    const content = [{ type: 'text', text: TEX, styles: {} }];
    expect(definition.text({ props: {}, content })).toBe(TEX);
    expect(definition.canContain).toBe('none');
    expect(definition.markdown({ props: {}, content }, '')).toBe(`$$\n${TEX}\n$$`);
    expect(
      definition.content!.safeParse([{ type: 'text', text: 'x', styles: { bold: true } }]).success,
    ).toBe(false);
  });
});

describe('inline equations', () => {
  it('round-trip through the editor as plain inline content', () => {
    const stored: Inline[] = [
      { type: 'text', text: 'Khi ', styles: {} },
      { type: 'equation', expression: 'x^2' },
    ];
    const editor = decodeInline(stored);
    expect(editor[1]).toEqual({ type: 'inlineEquation', props: {}, content: 'x^2' });
    expect(encodeInline(editor)).toEqual(stored);
    // The editor may also hand plain content over as text runs.
    expect(
      encodeInline([{ type: 'inlineEquation', props: {}, content: [{ type: 'text', text: 'y' }] }]),
    ).toEqual([{ type: 'equation', expression: 'y' }]);
  });

  it('count as their source in search text and write $…$ in Markdown', () => {
    const content: Inline[] = [
      { type: 'text', text: 'Định lý ', styles: {} },
      { type: 'equation', expression: 'a^2+b^2=c^2' },
      { type: 'equation', expression: '  ' },
    ];
    expect(richTextToPlain(content)).toBe('Định lý a^2+b^2=c^2  ');
    expect(richTextToMarkdown(content)).toBe('Định lý $a^2+b^2=c^2$');
    expect(inlineSchema.safeParse({ type: 'equation', expression: 'x' }).success).toBe(true);
    expect(inlineSchema.safeParse({ type: 'equation', expression: 'x', extra: 1 }).success).toBe(
      false,
    );
  });
});
