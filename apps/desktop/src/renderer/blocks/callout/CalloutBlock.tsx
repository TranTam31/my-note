// Editor half of the callout (PLAN.md P11.4, ARCHITECTURE.md §7.4): text beside an emoji in a
// coloured box, with the blocks under it drawn inside the box, as in Notion. BlockNote's frame
// (`renderFrame`) draws the box around the block's content and children; the icon is chrome
// outside the slot, so ProseMirror leaves its clicks alone.
import { defaultProps } from '@blocknote/core';
import { createReactBlockSpec, type ReactCustomBlockFrameProps } from '@blocknote/react';
import { DEFAULT_CALLOUT_ICON } from '@mynote/model';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { canEdit } from '../../editor/page-lock';
import { Icon } from '../../ui/icon/Icon';
import { IconChoices } from '../../ui/icon-picker/IconPicker';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import styles from './callout.module.css';

const calloutConfig = {
  type: 'callout',
  propSchema: {
    textColor: defaultProps.textColor,
    backgroundColor: defaultProps.backgroundColor,
    textAlignment: defaultProps.textAlignment,
    icon: { default: DEFAULT_CALLOUT_ICON as string },
  },
  content: 'inline',
} as const;

/** The box: the icon button, then the slot where BlockNote mounts the text and the children. */
function CalloutFrame({
  block,
  editor,
  slotRef,
}: ReactCustomBlockFrameProps<typeof calloutConfig>) {
  const [at, setAt] = useState<Anchor | null>(null);
  const icon = block.props.icon;
  return (
    <div
      className={styles.callout}
      data-testid="callout"
      data-callout-color={block.props.backgroundColor}
    >
      <button
        type="button"
        className={icon ? styles.icon : styles.addIcon}
        contentEditable={false}
        disabled={!editor.isEditable}
        aria-label={icon ? 'Change icon' : 'Add icon'}
        data-testid="callout-icon"
        onMouseDown={(event) => event.preventDefault()}
        // A locked page keeps its icon (§6.3).
        onClick={(event) => canEdit(editor) && setAt(anchorBelow(event.currentTarget))}
      >
        {icon || <Icon name="plus" size={14} />}
      </button>
      <div ref={slotRef} className={styles.slot} />
      {at &&
        createPortal(
          <Popover at={at} onClose={() => setAt(null)} testId="callout-icon-picker" width={336}>
            <IconChoices
              onPick={(next) => {
                setAt(null);
                editor.updateBlock(block.id, { props: { icon: next ?? '' } });
                // Typing (and undo) goes on in the editor, not in the closed grid.
                editor.focus();
              }}
            />
          </Popover>,
          document.body,
        )}
    </div>
  );
}

export const calloutBlockSpec = createReactBlockSpec(calloutConfig, {
  meta: {
    // A block dropped on the callout goes inside it, as in Notion.
    dropsIntoChildren: () => true,
  },
  // Enter starts a block inside the callout; Enter on an empty last block inside leaves it.
  // Backspace at the start of the text turns it back into a paragraph, keeping its blocks.
  experimental_keyboard: {
    enter: 'into-children',
    emptyChildEnter: 'exit-at-end',
  },
  render: ({ contentRef }) => <div ref={contentRef} />,
  renderFrame: CalloutFrame,
});
