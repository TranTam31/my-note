// Database block (ARCHITECTURE.md §6.3, §6.7, §7.4). Its props hold the schema and the views; its
// children are its records (page rows). Inside a hosting editor it is a placeholder with no props:
// schema and views are read from the store and changed only through the view UI, so the host can
// never write a stale schema.
import { databasePropsSchema, type DatabaseProps } from '../database/schema';
import type { BlockTypeDefinition } from '../registry';

/** What a hosting editor reports for a database block; never written (placement only). */
const PLACEHOLDER: DatabaseProps = {
  title: '',
  properties: [{ id: 'title', name: 'Name', type: 'title' }],
  views: [{ id: 'view', name: 'Table view', layout: 'table', filters: [], sorts: [], columns: [] }],
};

export const database: BlockTypeDefinition<DatabaseProps, null> = {
  type: 'database',
  version: 1,
  props: databasePropsSchema,
  content: null,
  // The schema is content (§6.8); views, filters and widths are settings.
  contentProps: ['title', 'properties'],
  text: ({ props }) => props.title,
  links: () => [],
  markdown: ({ props }, children) => {
    const title = `**${props.title || 'Untitled database'}**`;
    return children ? `${title}\n\n${children}` : title;
  },
  canContain: 'records',
  loadChildrenWithParent: false,
  placementOnly: true,
  editor: {
    editorType: 'database',
    encode: () => ({ props: PLACEHOLDER, content: null }),
    decode: () => ({ props: {}, content: undefined }),
  },
};
