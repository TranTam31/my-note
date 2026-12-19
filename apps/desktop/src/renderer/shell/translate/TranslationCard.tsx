// The translation card (ARCHITECTURE.md §14.6, design/english.html state 9): under the selection,
// the languages, the translation, Copy, and Collect on a page in the study area (§14.6); a
// failure says why with Try again. It closes on Escape or
// a click outside, and when the page scrolls under it.
import { useEffect, useMemo, useState } from 'react';
import { call } from '../../services/bridge';
import { collectorForSelection } from '../../services/collect';
import {
  closeTranslation,
  retryTranslation,
  translationLanguageName,
  useTranslationCard,
} from '../../services/translation';
import { Button } from '../../ui/button/Button';
import { Icon } from '../../ui/icon/Icon';
import { Popover } from '../../ui/popover/Popover';
import styles from './TranslationCard.module.css';

const WIDTH = 360;
/** Below the selection unless less than this is left under it. */
const ROOM_BELOW = 180;

export function TranslationCard() {
  const card = useTranslationCard();
  /** The card whose translation was copied ("Copied" until another card opens). */
  const [copiedId, setCopiedId] = useState<number | null>(null);
  // On a page in the study area, Collect takes the selection the card was opened for (§14.6):
  // read now, since pressing the card's button moves the focus out of the editor.
  const cardId = card?.id;
  const collector = useMemo(
    () => (cardId === undefined ? null : collectorForSelection()),
    [cardId],
  );
  useEffect(() => {
    if (!card) return;
    // The selection moves with the page; the card does not.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-testid="translation-card"]')) return;
      closeTranslation();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [card]);
  if (!card) return null;
  const below = window.innerHeight - card.at.bottom >= ROOM_BELOW;
  const at = { x: card.at.left, y: below ? card.at.bottom + 6 : Math.max(8, card.at.top - 6) };
  const result = card.result;
  const from = result
    ? translationLanguageName(result.detected ?? (result.from === 'auto' ? '' : result.from))
    : '';
  const copied = copiedId === card.id;
  const copy = () => {
    if (!result) return;
    const id = card.id;
    void call('clipboard.writeText', { text: result.text }).then(() => setCopiedId(id));
  };
  return (
    <Popover
      // Above the selection, the card is placed again when its height changes.
      key={below ? card.id : `${card.id}-${card.status}`}
      at={at}
      above={!below}
      width={WIDTH}
      onClose={closeTranslation}
      testId="translation-card"
    >
      <div className={styles.card} data-status={card.status}>
        <div className={styles.languages} data-testid="translation-languages">
          <Icon name="translate" size={14} />
          {result ? (
            <span>
              {from ? `${from} → ` : ''}
              {translationLanguageName(result.to)}
            </span>
          ) : (
            <span>Translate</span>
          )}
        </div>
        {card.status === 'loading' && (
          <div className={styles.loading} data-testid="translation-loading">
            Translating…
          </div>
        )}
        {card.status === 'done' && result && (
          <div className={styles.text} data-testid="translation-text">
            {result.text}
          </div>
        )}
        {card.status === 'error' && (
          <div className={styles.error} role="alert" data-testid="translation-error">
            {card.error}
          </div>
        )}
        <div className={styles.actions}>
          {card.status === 'done' && (
            <Button size="small" icon="copy" onClick={copy} data-testid="translation-copy">
              {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
          {card.status === 'done' && result && collector && (
            <Button
              size="small"
              icon="collect"
              data-testid="translation-collect"
              onClick={() => {
                closeTranslation();
                void collector(result.text);
              }}
            >
              Collect
            </Button>
          )}
          {card.status === 'error' && (
            <Button size="small" onClick={retryTranslation} data-testid="translation-retry">
              Try again
            </Button>
          )}
        </div>
      </div>
    </Popover>
  );
}
