// Link mentions (PLAN.md P11.11): which links count as bare (their text is their own address),
// replacing them with web mentions, web mentions carrying an icon and a description, ICO icons,
// and Notion's link-mention records pasted as web mentions.
import { NOTION_FORMATS, parseNotionClipboard } from '@mynote/import';
import {
  bareLinkAddress,
  bareLinkAddresses,
  blockTypes,
  decodeInline,
  encodeInline,
  inlineSchema,
  ORDINARY_PASTE,
  preparePaste,
  referencedAssets,
  replaceBareLinks,
  richTextToMarkdown,
  sniffMediaType,
  validateFragment,
  webMentionFromPreview,
  type Inline,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const plain = (text: string) => ({ type: 'text', text, styles: {} });
const link = (href: string, text = href) => ({ type: 'link', href, content: [plain(text)] });
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

describe('bare links', () => {
  it('are web links whose text is their own address', () => {
    expect(bareLinkAddress(link(VIDEO))).toBe(VIDEO);
    // Shown decoded, stored encoded; with or without a final slash; text as one string.
    const encoded = encodeURI('https://vi.example/bài-viết');
    expect(bareLinkAddress(link(encoded, 'https://vi.example/bài-viết'))).toBe(encoded);
    expect(bareLinkAddress(link('https://a.example/', 'https://a.example'))).toBe(
      'https://a.example/',
    );
    expect(bareLinkAddress({ type: 'link', href: VIDEO, content: VIDEO })).toBe(VIDEO);
    expect(bareLinkAddress(link(VIDEO, `  ${VIDEO} `))).toBe(VIDEO);
  });

  it('leave out links with words of their own, other schemes and anything else', () => {
    expect(bareLinkAddress(link('https://shop.example/', 'Thế Giới Di Động'))).toBeNull();
    expect(bareLinkAddress(link('https://a.example/x', 'https://a.example/y'))).toBeNull();
    expect(bareLinkAddress(link('mynote://block/x'))).toBeNull();
    expect(bareLinkAddress(link('mailto:a@example.com'))).toBeNull();
    expect(bareLinkAddress(link('https://a.example', ''))).toBeNull();
    expect(bareLinkAddress(plain(VIDEO))).toBeNull();
    expect(bareLinkAddress(null)).toBeNull();
    // A malformed escape is compared as written.
    expect(bareLinkAddress(link('https://a.example/%E0'))).toBe('https://a.example/%E0');
  });

  it('are listed in order, repeats included, and replaced where a mention is given', () => {
    const content = [
      plain('a '),
      link(VIDEO),
      plain(' b '),
      link('https://x.example'),
      link(VIDEO),
    ];
    expect(bareLinkAddresses(content)).toEqual([VIDEO, 'https://x.example', VIDEO]);
    expect(bareLinkAddresses('text')).toEqual([]);
    const replaced = replaceBareLinks(content, (url) => (url === VIDEO ? { m: url } : undefined));
    expect(replaced).toEqual({
      content: [plain('a '), { m: VIDEO }, plain(' b '), link('https://x.example'), { m: VIDEO }],
      count: 2,
    });
    expect(replaceBareLinks(content, () => undefined)).toBeNull();
    expect(replaceBareLinks(null, () => 1)).toBeNull();
  });
});

describe('web mentions with an icon and a description', () => {
  const mention: Inline = {
    type: 'webMention',
    url: 'https://news.example/a',
    title: 'Bài viết',
    provider: 'Tin tức',
    description: 'Mô tả ngắn',
    thumbnailAssetId: uuid(1),
    iconAssetId: uuid(2),
  };

  it('are valid, round-trip through the editor, and refer to both assets', () => {
    expect(inlineSchema.safeParse(mention).success).toBe(true);
    expect(inlineSchema.safeParse({ ...mention, iconAssetId: 'not-an-id' }).success).toBe(false);
    const editor = decodeInline([mention]);
    expect(editor[0]).toEqual({
      type: 'webMention',
      props: {
        url: 'https://news.example/a',
        title: 'Bài viết',
        author: '',
        provider: 'Tin tức',
        description: 'Mô tả ngắn',
        thumbnailAssetId: uuid(1),
        iconAssetId: uuid(2),
      },
    });
    expect(encodeInline(editor)).toEqual([mention]);
    expect(referencedAssets({}, [mention])).toEqual([uuid(1), uuid(2)]);
    expect(richTextToMarkdown([mention])).toBe('[Bài viết](https://news.example/a)');
  });

  it('are made from a preview with only the fields it has', () => {
    expect(webMentionFromPreview({ url: VIDEO, title: 'V', author: 'A', provider: '' })).toEqual({
      type: 'webMention',
      url: VIDEO,
      title: 'V',
      author: 'A',
    });
  });

  it('take ICO site icons as images', () => {
    expect(sniffMediaType(new Uint8Array([0, 0, 1, 0, 1, 0, 16, 16]))).toBe('image/x-icon');
    // No images in it: not an icon.
    expect(sniffMediaType(new Uint8Array([0, 0, 1, 0, 0, 0, 16, 16]))).not.toBe('image/x-icon');
  });
});

describe('Notion link mentions pasted', () => {
  it('become web mentions with what Notion stored, without a fetch', () => {
    const records = {
      [uuid(1)]: {
        value: {
          id: uuid(1),
          type: 'text',
          properties: {
            title: [
              ['Xem '],
              [
                '‣',
                [
                  [
                    'lm',
                    {
                      href: VIDEO,
                      title: 'GTA: Thương hiệu giải trí',
                      link_author: 'Người Thành Công',
                      link_provider: 'YouTube',
                      description: 'Tóm tắt sách',
                      icon_url: 'https://www.youtube.com/favicon.ico',
                    },
                  ],
                ],
              ],
              [' và '],
              ['‣', [['lm', { href: 'javascript:alert(1)', title: 'x' }]]],
            ],
          },
        },
      },
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [{ blockId: uuid(1), blockSubtree: { block: records } }],
      }),
    });
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    expect(validated.blocks[0]!.content).toEqual([
      plain('Xem '),
      {
        type: 'webMention',
        url: VIDEO,
        title: 'GTA: Thương hiệu giải trí',
        author: 'Người Thành Công',
        provider: 'YouTube',
        description: 'Tóm tắt sách',
      },
      plain(' và '),
      // Not a web address: its title as text.
      plain('x'),
    ]);
  });
});
