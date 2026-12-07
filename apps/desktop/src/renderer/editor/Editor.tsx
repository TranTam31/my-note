import '@blocknote/core/style.css';
import '@blocknote/mantine/style.css';
import { BlockNoteView } from '@blocknote/mantine';
import { useCreateBlockNote } from '@blocknote/react';
import { useSyncExternalStore } from 'react';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribe = (onChange: () => void) => {
  darkQuery.addEventListener('change', onChange);
  return () => darkQuery.removeEventListener('change', onChange);
};

/** BlockNote with the default schema (PLAN.md P1.4). Loading and saving arrive in P2. */
export function Editor() {
  const editor = useCreateBlockNote();
  const dark = useSyncExternalStore(subscribe, () => darkQuery.matches);
  return <BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} data-testid="editor" />;
}
