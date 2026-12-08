// Inline web mention (ARCHITECTURE.md §6.3, §7.4): a stored link preview shown as its title, with
// its stored thumbnail. Clicking opens the link in the default browser.
import { assetUrl } from '@mynote/model';
import { createReactInlineContentSpec } from '@blocknote/react';
import { useState } from 'react';
import { request } from '../../services/bridge';
import { notify } from '../../services/notices';
import styles from './media.module.css';

function WebMentionLabel(props: {
  url: string;
  title: string;
  provider: string;
  author: string;
  thumbnailAssetId: string;
}) {
  const [failed, setFailed] = useState(false);
  const tooltip = [
    props.title,
    [props.author, props.provider].filter(Boolean).join(' · '),
    props.url,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <span
      className={styles.webMention}
      data-testid="web-mention"
      data-url={props.url}
      title={tooltip}
      onClick={(event) => {
        event.preventDefault();
        void request('links.open', { url: props.url }).then((result) => {
          if (!result.ok) notify({ message: result.error.message, tone: 'error' });
        });
      }}
    >
      {props.thumbnailAssetId && !failed ? (
        <img
          className={styles.webMentionImage}
          src={assetUrl(props.thumbnailAssetId)}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span aria-hidden="true">🔗</span>
      )}
      {props.title || props.url}
    </span>
  );
}

export const webMentionSpec = createReactInlineContentSpec(
  {
    type: 'webMention',
    propSchema: {
      url: { default: '' },
      title: { default: '' },
      author: { default: '' },
      provider: { default: '' },
      thumbnailAssetId: { default: '' },
    },
    content: 'none',
  },
  { render: ({ inlineContent }) => <WebMentionLabel {...inlineContent.props} /> },
);
