// A term's sentence with the phrase in bold (ARCHITECTURE.md §14.6): the chip's hover card and
// the term view's places. Offsets that no longer fit show the sentence unmarked.
import styles from './TermChips.module.css';

export function Sentence({
  sentence,
  start,
  end,
  testId,
}: {
  sentence: string;
  start: number;
  end: number;
  testId?: string;
}) {
  const fits = start >= 0 && start < end && end <= sentence.length;
  return (
    <div className={styles.quote} data-testid={testId}>
      {fits ? (
        <>
          {sentence.slice(0, start)}
          <b>{sentence.slice(start, end)}</b>
          {sentence.slice(end)}
        </>
      ) : (
        sentence
      )}
    </div>
  );
}
