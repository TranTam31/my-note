// Editor half of the database block (ARCHITECTURE.md §7.3, §7.4): no props in the editor; the
// schema, views and records come from the store. Not selectable, so ProseMirror leaves the events
// inside the view (inputs, menus, clicks) alone.
import { createReactBlockSpec } from '@blocknote/react';
import { DatabaseView } from './DatabaseView';

export const databaseBlockSpec = createReactBlockSpec(
  { type: 'database', propSchema: {}, content: 'none' },
  {
    meta: { selectable: false },
    render: ({ block }) => <DatabaseView databaseId={block.id} />,
  },
);
