// Image, file, bookmark and embed blocks (ARCHITECTURE.md §6.3, §7.4, §10). Images and files point
// at a stored asset; bookmarks and embeds keep a preview fetched once, on request, so nothing
// remote is loaded to show them.
import { z } from 'zod';
import { idSchema } from '../inline';
import { parseWebUrl, youTubeVideoId } from '../media';
import type { BlockTypeDefinition, EditorBlock } from '../registry';

const name = z.string().min(1).max(1_000);
const caption = z.string().min(1).max(10_000);
const url = z
  .string()
  .max(8_192)
  .refine((value) => parseWebUrl(value) !== null, 'Not a web address.');
const text = z.string().min(1).max(10_000);

/** Asset links of every media block, as the protocol serves them (§6.9). */
export function assetUrl(assetId: string): string {
  return `mynote-asset://asset/${assetId}`;
}

/** BlockNote props are strings with '' for "not set"; stored props leave unset values out. */
function stringProps<K extends string>(
  block: EditorBlock,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value = block.props[key];
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}

function editorProps(props: object, keys: readonly string[]): Record<string, unknown> {
  const record = props as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => [key, record[key] ?? '']));
}

export interface AssetBlockProps {
  assetId: string;
  /** The file name it had when stored (shown on file blocks, offered by Save a copy…). */
  name?: string;
  caption?: string;
  /**
   * Images only: the width the image was resized to, in CSS pixels (PLAN.md P11.9). Unset, it is
   * as wide as its column allows; a column narrower than this shrinks it without changing it.
   */
  width?: number;
}

/** Limits of a resized image's width, in pixels. */
export const IMAGE_MIN_WIDTH = 40;
export const IMAGE_MAX_WIDTH = 4_000;

/** A width as stored: whole pixels within the limits, or undefined for none. */
export function imageWidth(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.min(IMAGE_MAX_WIDTH, Math.max(IMAGE_MIN_WIDTH, Math.round(value)));
}

const assetPropsSchema = z
  .object({
    assetId: idSchema,
    name: name.optional(),
    caption: caption.optional(),
    width: z.number().int().min(IMAGE_MIN_WIDTH).max(IMAGE_MAX_WIDTH).optional(),
  })
  .strict() as z.ZodType<AssetBlockProps>;

const ASSET_KEYS = ['assetId', 'name', 'caption'] as const;

function assetBlock(
  type: 'image' | 'file',
  markdown: (props: AssetBlockProps) => string,
): BlockTypeDefinition<AssetBlockProps, null> {
  return {
    type,
    version: 1,
    props:
      type === 'image'
        ? assetPropsSchema
        : (assetPropsSchema.refine(
            (props) => props.width === undefined,
            'Only images have a width.',
          ) as z.ZodType<AssetBlockProps>),
    content: null,
    contentProps: ['assetId', 'name', 'caption'],
    text: ({ props }) => [props.name, props.caption].filter(Boolean).join(' '),
    links: () => [],
    markdown: ({ props }) => markdown(props),
    canContain: 'none',
    loadChildrenWithParent: true,
    editor: {
      editorType: type,
      encode: (block) => {
        const props = stringProps(block, ASSET_KEYS) as unknown as AssetBlockProps;
        const width = type === 'image' ? imageWidth(block.props.width) : undefined;
        if (width !== undefined) props.width = width;
        return { props, content: null };
      },
      decode: ({ props }) => ({
        props: {
          ...editorProps(props, ASSET_KEYS),
          ...(type === 'image' ? { width: props.width ?? 0 } : {}),
        },
        content: undefined,
      }),
    },
  };
}

const label = (value: string) => value.replace(/[[\]\\]/g, (c) => `\\${c}`);

export const image = assetBlock(
  'image',
  (props) => `![${label(props.caption ?? props.name ?? 'Image')}](${assetUrl(props.assetId)})`,
);

export const file = assetBlock(
  'file',
  (props) => `[${label(props.name ?? 'File')}](${assetUrl(props.assetId)})`,
);

export interface BookmarkProps {
  url: string;
  title?: string;
  description?: string;
  provider?: string;
  thumbnailAssetId?: string;
}

const BOOKMARK_KEYS = ['url', 'title', 'description', 'provider', 'thumbnailAssetId'] as const;

export const bookmark: BlockTypeDefinition<BookmarkProps, null> = {
  type: 'bookmark',
  version: 1,
  props: z
    .object({
      url,
      title: text.optional(),
      description: text.optional(),
      provider: text.optional(),
      thumbnailAssetId: idSchema.optional(),
    })
    .strict() as z.ZodType<BookmarkProps>,
  content: null,
  contentProps: ['url', 'title', 'description', 'provider', 'thumbnailAssetId'],
  text: ({ props }) => [props.title, props.description, props.url].filter(Boolean).join(' '),
  links: () => [],
  markdown: ({ props }) => `[${label(props.title ?? props.url)}](${props.url})`,
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'bookmark',
    encode: (block) => ({
      props: stringProps(block, BOOKMARK_KEYS) as unknown as BookmarkProps,
      content: null,
    }),
    decode: ({ props }) => ({ props: editorProps(props, BOOKMARK_KEYS), content: undefined }),
  },
};

export interface EmbedProps {
  /** A YouTube video link (the only provider in the first release, §10). */
  url: string;
  title?: string;
  provider?: string;
  author?: string;
  thumbnailAssetId?: string;
}

const EMBED_KEYS = ['url', 'title', 'provider', 'author', 'thumbnailAssetId'] as const;

export const embed: BlockTypeDefinition<EmbedProps, null> = {
  type: 'embed',
  version: 1,
  props: z
    .object({
      url: url.refine((value) => youTubeVideoId(value) !== null, 'Not a YouTube video.'),
      title: text.optional(),
      provider: text.optional(),
      author: text.optional(),
      thumbnailAssetId: idSchema.optional(),
    })
    .strict() as z.ZodType<EmbedProps>,
  content: null,
  contentProps: ['url', 'title', 'provider', 'author', 'thumbnailAssetId'],
  text: ({ props }) => [props.title, props.author].filter(Boolean).join(' '),
  links: () => [],
  markdown: ({ props }) => `[${label(props.title ?? props.url)}](${props.url})`,
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'embed',
    encode: (block) => ({
      props: stringProps(block, EMBED_KEYS) as unknown as EmbedProps,
      content: null,
    }),
    decode: ({ props }) => ({ props: editorProps(props, EMBED_KEYS), content: undefined }),
  },
};

/**
 * Asset IDs a stored block refers to (§6.11 invariant 6): `assetId` and `thumbnailAssetId` in its
 * props, and web mention thumbnails and icons anywhere in its content (rich text, table cells). Nested props
 * (a fallback block's source record) are not looked at.
 */
export function referencedAssets(props: unknown, content: unknown): string[] {
  const out = new Set<string>();
  const top = (props ?? {}) as Record<string, unknown>;
  for (const key of ['assetId', 'thumbnailAssetId']) {
    if (typeof top[key] === 'string') out.add(top[key]);
  }
  const walk = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (record.type === 'webMention') {
        if (typeof record.thumbnailAssetId === 'string') out.add(record.thumbnailAssetId);
        if (typeof record.iconAssetId === 'string') out.add(record.iconAssetId);
      } else Object.values(record).forEach(walk);
    }
  };
  walk(content);
  return [...out];
}
