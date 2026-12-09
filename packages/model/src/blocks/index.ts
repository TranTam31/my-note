import { defineRegistry } from '../registry';
import { codeBlock } from './code';
import { database } from './database';
import { divider } from './divider';
import { equation } from './equation';
import { fallback } from './fallback';
import { bookmark, embed, file, image } from './media';
import { page, workspace } from './page';
import { table } from './table';
import {
  bulletListItem,
  callout,
  checkListItem,
  heading,
  numberedListItem,
  paragraph,
  quote,
  toggleHeading,
  toggleListItem,
} from './text-blocks';

export { page, workspace } from './page';
export type { PageProps } from './page';
export { database } from './database';
export { divider } from './divider';
export type { DividerProps } from './divider';
export { equation } from './equation';
export type { EquationProps } from './equation';
export { codeBlock, codeContent } from './code';
export {
  CODE_LANGUAGES,
  codeLanguageId,
  codeLanguageName,
  isCodeLanguageId,
  matchCodeLanguages,
  type CodeLanguage,
} from './code-languages';
export type { CodeBlockProps } from './code';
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
  quote,
  callout,
  divider,
  codeBlock,
  equation,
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
