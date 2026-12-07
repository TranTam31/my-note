// Editor half of the fallback block (ARCHITECTURE.md §7.4): a read-only box for imported content
// MyNote cannot edit yet. It shows the source type and readable text; the source record is kept.
import { createReactBlockSpec } from '@blocknote/react';
import styles from '../blocks.module.css';

const SOURCE_NAMES: Record<string, string> = { notion: 'Notion' };

export const fallbackBlockSpec = createReactBlockSpec(
  {
    type: 'fallback',
    propSchema: {
      sourceSystem: { default: 'unknown' },
      sourceType: { default: 'unknown' },
      text: { default: '' },
      source: { default: '' },
    },
    content: 'none',
  },
  {
    render: ({ block }) => {
      const system = SOURCE_NAMES[block.props.sourceSystem] ?? block.props.sourceSystem;
      return (
        <div
          className={styles.fallback}
          data-testid="fallback-block"
          data-source-type={block.props.sourceType}
          contentEditable={false}
        >
          <div className={styles.fallbackLabel}>
            {system} {block.props.sourceType.replace(/_/g, ' ')} · not editable yet
          </div>
          {block.props.text && <div className={styles.fallbackText}>{block.props.text}</div>}
        </div>
      );
    },
  },
);
