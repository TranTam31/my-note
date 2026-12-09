// Equations from every source (PLAN.md P11.5): Markdown `$$…$$` and `$…$`, the Notion export and
// Notion paste, as block and inline equations instead of boxes and inline code.
import { NOTION_FORMATS, parseNotionClipboard } from '@mynote/import';
import {
  planMarkdownImport,
  planNotionImport,
  type ExportSource,
  type ImportBlock,
} from '@mynote/import/files';
import {
  blockTypes,
  ORDINARY_PASTE,
  preparePaste,
  validateFragment,
  type Inline,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const encoder = new TextEncoder();

function source(
  files: Record<string, string>,
): ExportSource & { has(name: string): Promise<boolean> } {
  return {
    names: Object.keys(files),
    read: (name) => Promise.resolve(encoder.encode(files[name]!)),
    has: (name) => Promise.resolve(name in files),
  };
}

function expectValid(blocks: readonly ImportBlock[]): void {
  for (const block of blocks) {
    const definition = blockTypes.get(block.type)!;
    expect(definition.props.safeParse(block.props).success, block.type).toBe(true);
    if (definition.content) {
      expect(definition.content.safeParse(block.content).success, block.type).toBe(true);
    }
    expectValid(block.children);
  }
}

async function markdown(body: string): Promise<ImportBlock[]> {
  const plan = await planMarkdownImport(source({ 'Toán.md': body }), {
    runId: 'run-eq',
    title: 'Notes',
    storeAsset: () => null,
  });
  expectValid(plan.roots);
  return plan.roots[0]!.children;
}

const equations = (content: unknown) =>
  (content as Inline[]).filter((i) => i.type === 'equation').map((i) => i.expression);

describe('Markdown math', () => {
  it('reads $$ … $$ on its own lines as a block equation', async () => {
    const blocks = await markdown('Trước\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$\n\nSau\n');
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'equation', 'paragraph']);
    expect(blocks[1]!.content).toEqual([
      { type: 'text', text: '\\int_0^1 x^2 \\, dx = \\frac{1}{3}', styles: {} },
    ]);
    const single = await markdown('$$E = mc^2$$\n');
    expect(single.map((b) => b.type)).toEqual(['equation']);
  });

  it('reads $ … $ inside text as inline equations and leaves prices alone', async () => {
    const [math] = await markdown('Định lý $a^2 + b^2 = c^2$ và **đậm $x_1$**.\n');
    expect(equations(math!.content)).toEqual(['a^2 + b^2 = c^2', 'x_1']);
    const [prices] = await markdown('Giá $5 và $10, hoặc $ 3 $, hoặc \\$x\\$.\n');
    expect(equations(prices!.content)).toEqual([]);
    const [money] = await markdown('Từ $5,$10 đến $20.\n');
    expect(equations(money!.content)).toEqual([]);
    // Inline code keeps its dollars.
    const [code] = await markdown('Chạy `echo $HOME$` nhé.\n');
    expect(equations(code!.content)).toEqual([]);
  });
});

describe('Notion export equations', () => {
  it('makes block equations and inline equations from the export', async () => {
    const id = (n: number) => `4306b585-70bb-8000-8000-${String(n).padStart(12, '0')}`;
    const hex = id(1).replace(/-/g, '');
    const page = `<html><head><title>Toán</title></head><body><article id="${id(1)}" class="page sans"><header><h1 class="page-title">Toán</h1></header><div class="page-body">
      <figure id="${id(2)}" class="equation" data-notion-equation="\\boxed{\\mathbf{u}\\cdot\\mathbf{v}}"><div class="equation-container"><annotation>x</annotation></div></figure>
      <p id="${id(3)}">Với <span data-notion-inline-equation="x^2">x2</span> thì xong.</p>
      </div></article></body></html>`;
    const plan = await planNotionImport(source({ [`Toán ${hex}.html`]: page }), {
      runId: 'run-eq',
      storeAsset: () => null,
    });
    expectValid(plan.roots);
    const [block, paragraph] = plan.roots[0]!.children;
    expect(block).toMatchObject({
      type: 'equation',
      props: {},
      content: [{ type: 'text', text: '\\boxed{\\mathbf{u}\\cdot\\mathbf{v}}', styles: {} }],
    });
    expect(paragraph!.content).toEqual([
      { type: 'text', text: 'Với ', styles: {} },
      { type: 'equation', expression: 'x^2' },
      { type: 'text', text: ' thì xong.', styles: {} },
    ]);
  });
});

describe('Notion paste equations', () => {
  it('pastes block equations and inline equations', () => {
    const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
    const records = {
      [id(1)]: {
        value: { id: id(1), type: 'equation', properties: { title: [['\\sum_{k=1}^n k']] } },
      },
      [id(2)]: {
        value: {
          id: id(2),
          type: 'text',
          properties: { title: [['Biết '], ['⁍', [['e', 'e^{i\\pi} + 1 = 0']]], [' rồi']] },
        },
      },
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [1, 2].map((n) => ({ blockId: id(n), blockSubtree: { block: records } })),
      }),
    });
    expect(result.issues).toEqual([]);
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    const [block, paragraph] = validated.blocks;
    expect(block).toMatchObject({
      type: 'equation',
      content: [{ type: 'text', text: '\\sum_{k=1}^n k', styles: {} }],
    });
    expect(paragraph!.content).toEqual([
      { type: 'text', text: 'Biết ', styles: {} },
      { type: 'equation', expression: 'e^{i\\pi} + 1 = 0' },
      { type: 'text', text: ' rồi', styles: {} },
    ]);
  });
});
