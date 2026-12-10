import {
  assetUrl,
  blockTypes,
  decodeInline,
  encodeEditorBlock,
  encodeInline,
  formatBytes,
  IMAGE_MAX_WIDTH,
  IMAGE_MIN_WIDTH,
  imageWidth,
  isImageType,
  parseWebUrl,
  referencedAssets,
  rowToEditorBlock,
  notionRecordWebBlock,
  sniffMediaType,
  webLinkBlock,
  youTubePlayerUrl,
  youTubeVideoId,
  type BlockRow,
  type Inline,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((v) => (typeof v === 'string' ? [...v].map((c) => c.charCodeAt(0)) : [v])),
  );

describe('media types from bytes (§6.9)', () => {
  it('recognizes images by their signature, never by name', () => {
    expect(sniffMediaType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0))).toBe('image/png');
    expect(sniffMediaType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffMediaType(bytes('GIF89a', 1, 0))).toBe('image/gif');
    expect(sniffMediaType(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('image/webp');
    expect(sniffMediaType(bytes(0, 0, 0, 0x1c, 'ftypavif'))).toBe('image/avif');
    expect(sniffMediaType(bytes('BM', ...new Array<number>(20).fill(0)))).toBe('image/bmp');
  });

  it('keeps other formats out of the image types', () => {
    expect(sniffMediaType(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMediaType(bytes(0x50, 0x4b, 3, 4))).toBe('application/zip');
    expect(sniffMediaType(bytes(0, 0, 0, 0x18, 'ftypmp42'))).toBe('video/mp4');
    // SVG can carry scripts: it is a file, not an image.
    expect(sniffMediaType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBe(
      'application/octet-stream',
    );
    expect(sniffMediaType(bytes('hello'))).toBe('application/octet-stream');
    expect(sniffMediaType(new Uint8Array())).toBe('application/octet-stream');
    expect(isImageType('image/svg+xml')).toBe(false);
    expect(isImageType('image/png')).toBe(true);
  });

  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12 * 1024 * 1024)).toBe('12 MB');
  });
});

describe('web links', () => {
  it('accepts http and https addresses with a host only', () => {
    expect(parseWebUrl(' https://example.com/a?b=1 ')?.href).toBe('https://example.com/a?b=1');
    expect(parseWebUrl('http://example.com')).not.toBeNull();
    for (const bad of [
      'example.com',
      'ftp://example.com/file',
      'javascript:alert(1)',
      'file:///C:/Windows',
      'https://user:pass@example.com/',
      'https://example.com/a b',
      'mynote://block/x',
      '',
    ]) {
      expect(parseWebUrl(bad), bad).toBeNull();
    }
  });

  it('finds YouTube video IDs in every link form', () => {
    const id = 'dQw4w9WgXcQ';
    for (const link of [
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&t=42s`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}?si=abc`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`,
    ]) {
      expect(youTubeVideoId(link), link).toBe(id);
    }
    expect(youTubeVideoId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(youTubeVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(youTubeVideoId('https://www.youtube.com/channel/abc')).toBeNull();
    expect(youTubePlayerUrl(id)).toBe(`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`);
    expect(() => youTubePlayerUrl('../../x')).toThrow();
  });
});

function roundTrip(row: BlockRow) {
  const block = rowToEditorBlock(blockTypes, { row, children: [] });
  return { block, encoded: encodeEditorBlock(blockTypes, block, null) };
}

function makeRow(type: string, props: Record<string, unknown>): BlockRow {
  return {
    id: uuid(1),
    type,
    parentId: uuid(0),
    sortKey: 'a0',
    content: null,
    props,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  } as BlockRow;
}

describe('media blocks (§6.3, §7.4)', () => {
  it('round-trip image and file props, leaving unset values out', () => {
    for (const type of ['image', 'file']) {
      const props = { assetId: uuid(9), name: 'Ảnh chụp.png', caption: 'Chú thích' };
      const { block, encoded } = roundTrip(makeRow(type, props));
      expect(block.type).toBe(type);
      expect(encoded).toMatchObject({ type, props, content: null, placementOnly: false });
      const bare = roundTrip(makeRow(type, { assetId: uuid(9) }));
      expect(bare.block.props).toEqual({
        assetId: uuid(9),
        name: '',
        caption: '',
        ...(type === 'image' ? { width: 0 } : {}),
      });
      expect(bare.encoded.props).toEqual({ assetId: uuid(9) });
    }
  });

  it('keep the width of a resized image in whole pixels within limits (P11.9)', () => {
    const sized = roundTrip(makeRow('image', { assetId: uuid(9), width: 320 }));
    expect(sized.block.props).toMatchObject({ width: 320 });
    expect(sized.encoded.props).toEqual({ assetId: uuid(9), width: 320 });
    // The editor's width is rounded and kept within the limits; 0 is "as wide as the column".
    const encode = (width: number) =>
      encodeEditorBlock(
        blockTypes,
        { ...sized.block, props: { ...sized.block.props, width } },
        null,
      ).props;
    expect(encode(250.6)).toEqual({ assetId: uuid(9), width: 251 });
    expect(encode(3)).toEqual({ assetId: uuid(9), width: IMAGE_MIN_WIDTH });
    expect(encode(99_999)).toEqual({ assetId: uuid(9), width: IMAGE_MAX_WIDTH });
    expect(encode(0)).toEqual({ assetId: uuid(9) });
    expect(imageWidth(Number.NaN)).toBeUndefined();
    expect(imageWidth('300')).toBeUndefined();
    // Stored widths are checked; files have none.
    const valid = (type: string, props: unknown) =>
      blockTypes.get(type)!.props.safeParse(props).success;
    expect(valid('image', { assetId: uuid(1), width: 300 })).toBe(true);
    expect(valid('image', { assetId: uuid(1), width: 30.5 })).toBe(false);
    expect(valid('image', { assetId: uuid(1), width: 10 })).toBe(false);
    expect(valid('file', { assetId: uuid(1), width: 300 })).toBe(false);
  });

  it('round-trip bookmark and embed previews', () => {
    const bookmark = {
      url: 'https://example.com/post',
      title: 'A post',
      description: 'About things',
      provider: 'Example',
      thumbnailAssetId: uuid(3),
    };
    expect(roundTrip(makeRow('bookmark', bookmark)).encoded.props).toEqual(bookmark);
    const embed = { url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Video', author: 'Someone' };
    expect(roundTrip(makeRow('embed', embed)).encoded.props).toEqual(embed);
  });

  it('validate what they store', () => {
    const valid = (type: string, props: unknown) =>
      blockTypes.get(type)!.props.safeParse(props).success;
    expect(valid('image', { assetId: uuid(1) })).toBe(true);
    expect(valid('image', { assetId: 'not-an-id' })).toBe(false);
    expect(valid('image', {})).toBe(false);
    expect(valid('bookmark', { url: 'javascript:alert(1)' })).toBe(false);
    expect(valid('bookmark', { url: 'https://example.com', extra: 1 })).toBe(false);
    expect(valid('embed', { url: 'https://example.com/video' })).toBe(false);
    expect(valid('embed', { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })).toBe(true);
  });

  it('give text for search and Markdown that points at the asset', () => {
    const image = blockTypes.get('image')!;
    const data = {
      props: { assetId: uuid(4), name: 'chart.png', caption: 'Doanh thu' },
      content: null,
    };
    expect(image.text(data)).toBe('chart.png Doanh thu');
    expect(image.markdown(data, '')).toBe(`![Doanh thu](${assetUrl(uuid(4))})`);
    const bookmark = blockTypes.get('bookmark')!;
    expect(
      bookmark.markdown(
        { props: { url: 'https://example.com', title: 'Ex [1]' }, content: null },
        '',
      ),
    ).toBe('[Ex \\[1\\]](https://example.com)');
  });

  it('list the assets a block refers to, in props and in web mentions', () => {
    const content: Inline[] = [
      { type: 'text', text: 'see ', styles: {} },
      { type: 'webMention', url: 'https://a.example', title: 'A', thumbnailAssetId: uuid(5) },
    ];
    expect(referencedAssets({ assetId: uuid(1) }, null)).toEqual([uuid(1)]);
    expect(referencedAssets({ url: 'x', thumbnailAssetId: uuid(2) }, null)).toEqual([uuid(2)]);
    expect(referencedAssets({}, content)).toEqual([uuid(5)]);
    // A fallback block's source record is not looked into.
    expect(referencedAssets({ source: { assetId: uuid(6) } }, null)).toEqual([]);
  });
});

describe('web mentions in rich text', () => {
  it('round-trip through the editor format', () => {
    const stored: Inline[] = [
      {
        type: 'webMention',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Video',
        author: 'Someone',
        provider: 'YouTube',
        thumbnailAssetId: uuid(7),
      },
      { type: 'webMention', url: 'https://example.com', title: 'Example' },
    ];
    const editor = decodeInline(stored);
    expect(editor[1]).toEqual({
      type: 'webMention',
      props: {
        url: 'https://example.com',
        title: 'Example',
        author: '',
        provider: '',
        description: '',
        thumbnailAssetId: '',
        iconAssetId: '',
      },
    });
    expect(encodeInline(editor)).toEqual(stored);
  });
});

describe('link blocks for imported web addresses (P11.12)', () => {
  it('makes an embed for a YouTube video and a bookmark for anything else on the web', () => {
    expect(webLinkBlock(' https://youtu.be/abcdefghijk ')).toEqual({
      type: 'embed',
      props: { url: 'https://youtu.be/abcdefghijk' },
    });
    expect(
      webLinkBlock('https://docs.example/d/1', { title: ' Tài liệu ', description: '' }),
    ).toEqual({
      type: 'bookmark',
      props: { url: 'https://docs.example/d/1', title: 'Tài liệu' },
    });
    expect(webLinkBlock('file:///C:/a.txt')).toBeNull();
    expect(webLinkBlock('not an address')).toBeNull();
  });

  it('reads Notion records of bookmarks, embeds, Drive files and YouTube videos only', () => {
    expect(
      notionRecordWebBlock({ type: 'embed', format: { display_source: 'https://maps.example/1' } }),
    ).toEqual({ type: 'bookmark', props: { url: 'https://maps.example/1' } });
    expect(
      notionRecordWebBlock({
        type: 'video',
        properties: { source: [['https://files.example/a.mp4']] },
      }),
    ).toBeNull();
    expect(
      notionRecordWebBlock({ type: 'text', properties: { link: [['https://lessons.example/']] } }),
    ).toBeNull();
    expect(notionRecordWebBlock({ type: 'bookmark', properties: {} })).toBeNull();
    expect(notionRecordWebBlock(null)).toBeNull();
  });
});
