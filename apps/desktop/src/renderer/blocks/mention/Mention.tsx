// Inline mention of a page or block by ID (ARCHITECTURE.md §6.3, §7.4): the label is the current
// title or text, looked up when rendering; struck through when the target is in the trash or gone.
import { createReactInlineContentSpec } from '@blocknote/react';
import { howFromEvent, nav } from '../../services/navigation';
import { displayTitle, useTarget } from '../../services/targets';
import styles from '../blocks.module.css';

/** Longest block text shown in a mention label. */
const MAX_LABEL = 80;

function MentionLabel({ targetId }: { targetId: string }) {
  const target = useTarget(targetId);
  const isPage = target?.type === 'page';
  let label = target === undefined ? '…' : displayTitle(target);
  if (target?.state === 'missing') label = 'Deleted block';
  if (label.length > MAX_LABEL) label = `${label.slice(0, MAX_LABEL)}…`;
  const state = target?.state ?? 'loading';
  return (
    <span
      className={`${styles.mention} ${state === 'trash' || state === 'missing' ? styles.gone : ''}`}
      data-testid="mention"
      data-target-id={targetId}
      data-state={state}
      title={
        state === 'trash' ? 'In the trash' : state === 'missing' ? 'Deleted for good' : undefined
      }
      onClick={(event) => {
        event.preventDefault();
        if (state === 'missing') return;
        nav.openBlock(targetId, howFromEvent(event));
      }}
      onAuxClick={(event) => {
        if (event.button === 1 && state !== 'missing') nav.openBlock(targetId, 'newTab');
      }}
    >
      {isPage ? (
        <span className={styles.mentionIcon} aria-hidden="true">
          {target?.icon ?? '📄'}
        </span>
      ) : (
        <span className={styles.mentionIcon} aria-hidden="true">
          ↗
        </span>
      )}
      {label}
    </span>
  );
}

export const mentionSpec = createReactInlineContentSpec(
  { type: 'mention', propSchema: { targetId: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => <MentionLabel targetId={inlineContent.props.targetId} />,
  },
);
