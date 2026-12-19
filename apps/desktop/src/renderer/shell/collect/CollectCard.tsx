// The meaning card after collecting a phrase (ARCHITECTURE.md §14.6, design/english.html states 4
// and 4b): under the selection, the phrase and a Meaning box holding the caret, filled with the
// phrase's translation (selected and faded until it is accepted or typed over) when translation
// is on. Enter saves the meaning, Escape or a click elsewhere leaves it empty; Enter and Escape put
// the caret back where it was. A term that has a meaning already shows it with "+1 place".
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  closeCollectCard,
  saveCollectedMeaning,
  useCollectCard,
  type CollectCardState,
} from '../../services/collect';
import { openTerm } from '../../services/terms';
import { Kbd } from '../../ui/button/Kbd';
import { Icon } from '../../ui/icon/Icon';
import { Popover } from '../../ui/popover/Popover';
import styles from './CollectCard.module.css';

const WIDTH = 360;
/** Below the selection unless less than this is left under it. */
const ROOM_BELOW = 220;

export function CollectCard() {
  const card = useCollectCard();
  if (!card) return null;
  const below = window.innerHeight - card.at.bottom >= ROOM_BELOW;
  const at = { x: card.at.left, y: below ? card.at.bottom + 6 : Math.max(8, card.at.top - 6) };
  return (
    <Popover
      key={card.id}
      at={at}
      above={!below}
      width={WIDTH}
      onClose={() => closeCollectCard(false)}
      testId="collect-card"
    >
      <CardBody card={card} />
    </Popover>
  );
}

function CardBody({ card }: { card: CollectCardState }) {
  const { term } = card;
  const asks = !term.meaning;
  const kicker = term.created
    ? `· ${card.pageTitle || 'Untitled'}`
    : term.added
      ? `· +1 place (${term.places} in all)`
      : '· already from this line';
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      // Before the popover's own Escape, which would leave the caret in the card's place.
      event.preventDefault();
      event.stopPropagation();
      closeCollectCard(true);
    }
  };
  return (
    <div className={styles.card} onKeyDown={onKeyDown} data-testid="collect-card-body">
      <div className={styles.kicker}>
        <span className={styles.ok}>
          <Icon name="tick" size={12} />
          {term.created ? 'Collected' : 'Already collected'}
        </span>
        <span>{kicker}</span>
      </div>
      <div className={styles.phrase} data-testid="collect-phrase">
        {term.phrase}
      </div>
      {asks ? (
        <MeaningBox card={card} />
      ) : (
        <KnownMeaning termId={term.id} meaning={term.meaning!} />
      )}
      {term.created || asks ? (
        <div className={styles.context} data-testid="collect-sentence">
          “{card.sentence.slice(0, card.start)}
          <b>{card.sentence.slice(card.start, card.end)}</b>
          {card.sentence.slice(card.end)}”
        </div>
      ) : (
        <div className={styles.context}>
          {term.added
            ? 'This sentence is added to its places. The term keeps its meaning and notes.'
            : 'This line is among its places already.'}
        </div>
      )}
      <div className={styles.foot}>
        {asks ? (
          <>
            <span>
              <Kbd>Enter</Kbd> Save meaning
            </span>
            <span>
              <Kbd>Esc</Kbd> Skip
            </span>
            {card.suggestion?.status === 'done' && (
              <span className={styles.end}>Type to replace</span>
            )}
          </>
        ) : (
          <>
            <span>
              <Kbd>Enter</Kbd> Open term
            </span>
            <span>
              <Kbd>Esc</Kbd> Close
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function MeaningBox({ card }: { card: CollectCardState }) {
  const input = useRef<HTMLInputElement>(null);
  /** What the person typed; until then the box shows the translation, if any. */
  const [typed, setTyped] = useState<string | null>(null);
  const suggestion = card.suggestion?.status === 'done' ? card.suggestion.text : null;
  const value = typed ?? suggestion ?? '';
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    // A translation that arrives is selected, so typing replaces it and Enter keeps it.
    if (suggestion !== null) input.current?.select();
  }, [suggestion]);
  const suggested = typed === null && suggestion !== null;
  return (
    <label className={styles.field}>
      <span className={styles.label}>Meaning</span>
      <input
        ref={input}
        className={styles.input}
        data-suggested={suggested || undefined}
        data-testid="collect-meaning"
        value={value}
        maxLength={500}
        spellCheck={false}
        placeholder={card.suggestion?.status === 'loading' ? 'Translating…' : 'Type a meaning'}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void saveCollectedMeaning(value);
          }
        }}
      />
      {suggested && <span className={styles.source}>Google Translate</span>}
    </label>
  );
}

function KnownMeaning({ termId, meaning }: { termId: string; meaning: string }) {
  const close = useRef<HTMLButtonElement>(null);
  // The focus comes into the card, so Enter opens the term (design state 4b) rather than
  // splitting the line beneath.
  useEffect(() => {
    close.current?.focus();
  }, []);
  return (
    <div className={styles.meaning}>
      <span className={styles.label}>Meaning</span>
      <span data-testid="collect-known-meaning">{meaning}</span>
      <button
        ref={close}
        type="button"
        className={styles.hiddenClose}
        aria-label="Open term"
        data-testid="collect-open-term"
        onClick={() => {
          closeCollectCard(false);
          openTerm(termId);
        }}
      />
    </div>
  );
}
