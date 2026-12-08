// Editor half of the page block (ARCHITECTURE.md §7.3, §7.4): a link to a subpage with no props.
// Its title and icon come from the store, so the hosting editor never writes a stale title.
import { createReactBlockSpec } from '@blocknote/react';
import { howFromEvent, nav } from '../../services/navigation';
import { displayTitle, useTarget } from '../../services/targets';
import styles from '../blocks.module.css';

function PageLink({ id }: { id: string }) {
  const target = useTarget(id);
  const gone = target !== undefined && target.state !== 'live';
  const open = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    nav.openPage(id, howFromEvent(event));
  };
  return (
    <div
      className={`${styles.pageLink} ${gone ? styles.gone : ''}`}
      data-testid="page-block"
      data-page-id={id}
      role="link"
      tabIndex={-1}
      contentEditable={false}
      onClick={open}
      onAuxClick={(event) => {
        if (event.button === 1) open(event);
      }}
      onMouseDown={(event) => {
        // Keep the editor's selection where it is; the click opens the page.
        if (event.button !== 0 || !event.shiftKey) return;
        event.preventDefault();
      }}
    >
      <span className={styles.pageIcon} aria-hidden="true">
        {target?.icon ?? '📄'}
      </span>
      <span className={styles.pageTitle}>{displayTitle(target)}</span>
    </div>
  );
}

export const pageBlockSpec = createReactBlockSpec(
  { type: 'page', propSchema: {}, content: 'none' },
  { render: ({ block }) => <PageLink id={block.id} /> },
);
