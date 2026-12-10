// A saved site's icon: its stored picture, the page's icon before it is saved, or a coloured letter.
import { assetUrl } from '@mynote/model';
import styles from './WebTab.module.css';

/** Colours for letter icons, picked by the name so a site keeps its colour. */
const LETTER_COLOURS = [
  '#e0453a',
  '#d48a1c',
  '#2f9e6a',
  '#2f80d1',
  '#7b5cc9',
  '#0f9aa0',
  '#c2477d',
];

function letterColour(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return LETTER_COLOURS[hash % LETTER_COLOURS.length]!;
}

export function SiteIcon({
  title,
  assetId,
  src,
  size = 40,
}: {
  title: string;
  assetId?: string;
  src?: string;
  size?: number;
}) {
  const picture = assetId ? assetUrl(assetId) : src;
  if (picture) {
    return (
      <img
        className={styles.siteIcon}
        src={picture}
        alt=""
        width={size}
        height={size}
        draggable={false}
        data-testid="site-icon"
      />
    );
  }
  const name = title.trim().replace(/^https?:\/\/(www\.)?/i, '');
  return (
    <span
      className={styles.siteLetter}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.45),
        background: letterColour(name),
      }}
      aria-hidden="true"
      data-testid="site-letter"
    >
      {(name[0] ?? '?').toLocaleUpperCase()}
    </span>
  );
}
