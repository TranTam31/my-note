// "Copy" on the code block under the mouse (PLAN.md P11.3), as in Notion. One button floats in
// the editor's container over the hovered block: BlockNote's block DOM is never changed (its
// redraws would undo that), and the text comes from the editor, not from the highlighted DOM.
import { useEffect, useState, type RefObject } from 'react';
import { request } from '../services/bridge';
import { notify } from '../services/notices';
import { Button } from '../ui/button/Button';
import { inIsland } from '../ui/islands';
import styles from './PageEditor.module.css';
import type { MyNoteEditor } from './schema';

interface Hovered {
  id: string;
  top: number;
  right: number;
}

export function CodeCopyButton({
  editor,
  containerRef,
}: {
  editor: MyNoteEditor;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const [hovered, setHovered] = useState<Hovered | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onOver = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || inIsland(target)) return;
      // The button itself sits outside the block; hovering it keeps it shown.
      if (target.closest('[data-code-copy]')) return;
      const code = target.closest<HTMLElement>('[data-content-type="codeBlock"]');
      const id = code?.closest<HTMLElement>('.bn-block-outer')?.dataset.id;
      if (!code || !id) {
        setHovered(null);
        return;
      }
      const box = code.getBoundingClientRect();
      const frame = container.getBoundingClientRect();
      setHovered({ id, top: box.top - frame.top + 6, right: frame.right - box.right + 8 });
    };
    const onLeave = () => setHovered(null);
    container.addEventListener('mouseover', onOver);
    container.addEventListener('mouseleave', onLeave);
    return () => {
      container.removeEventListener('mouseover', onOver);
      container.removeEventListener('mouseleave', onLeave);
    };
  }, [containerRef]);

  if (!hovered) return null;
  const copy = () => {
    const block = editor.getBlock(hovered.id);
    if (!block || block.type !== 'codeBlock') return;
    const content = (block.content ?? []) as { text?: string }[];
    const text = content.map((part) => part.text ?? '').join('');
    void request('clipboard.writeText', { text }).then((result) =>
      notify(
        result.ok
          ? { message: 'Code copied.' }
          : { message: 'The code could not be copied.', tone: 'error' },
      ),
    );
  };
  return (
    <div
      className={styles.codeCopy}
      style={{ top: hovered.top, right: hovered.right }}
      data-code-copy=""
      data-testid="code-copy"
    >
      <Button
        variant="text"
        size="small"
        icon="copy"
        // Keep the editor's selection: a click here is not a click in the text.
        onMouseDown={(event) => event.preventDefault()}
        onClick={copy}
      >
        Copy
      </Button>
    </div>
  );
}
