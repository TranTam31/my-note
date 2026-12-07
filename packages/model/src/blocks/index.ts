import { defineRegistry } from '../registry';
import { database } from './database';
import { fallback } from './fallback';
import { bookmark, embed, file, image } from './media';
import { page, workspace } from './page';
import { table } from './table';
import {
  bulletListItem,
  checkListItem,
  heading,
  numberedListItem,
  paragraph,
  toggleHeading,
  toggleListItem,
} from './text-blocks';

export { page, workspace } from './page';
export type { PageProps } from './page';
export { database } from './database';
export { fallback } from './fallback';
export { assetUrl, bookmark, embed, file, image, referencedAssets } from './media';
export type { AssetBlockProps, BookmarkProps, EmbedProps } from './media';
export type { FallbackProps } from './fallback';
export { table, encodeTable, decodeTable, matchSequence, tableGridSchema } from './table';
export type { TableGrid, TableProps, TableCellProps } from './table';
export * from './text-blocks';
export { encodeInline, decodeInline, UnsupportedContentError } from './inline-codec';

/** Every block type MyNote can store. Order is not significant. */
export const blockTypes = defineRegistry([
  paragraph,
  heading,
  toggleHeading,
  bulletListItem,
  numberedListItem,
  checkListItem,
  toggleListItem,
  table,
  fallback,
  image,
  file,
  bookmark,
  embed,
  database,
  page,
  workspace,
]);
