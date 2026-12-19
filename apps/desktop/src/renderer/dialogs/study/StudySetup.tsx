// Set up English study (ARCHITECTURE.md §14.6, design/english.html state 1): the sidebar's
// English entry opens this while the workspace has no study. Setting up writes the study block, a
// Topics database in it and the vocabulary in one worker transaction, then opens the study page.
import { useState, useSyncExternalStore } from 'react';
import { call, errorMessage } from '../../services/bridge';
import { nav } from '../../services/navigation';
import { notify } from '../../services/notices';
import { bumpRevision, setStudyId } from '../../services/workspace';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import dialogStyles from '../../ui/dialog/Dialog.module.css';
import { Kbd } from '../../ui/button/Kbd';
import { useShortcutKbd } from '../../services/shortcuts';
import styles from './StudySetup.module.css';

let open = false;
const listeners = new Set<() => void>();
const set = (next: boolean) => {
  open = next;
  for (const listener of [...listeners]) listener();
};

/** Opens the setup dialog. */
export function openStudySetup(): void {
  set(true);
}

/** Sets up English study and opens its page. Answers the study block's ID, or null on failure. */
export async function setUpStudy(): Promise<string | null> {
  try {
    const { studyId } = await call('study.setUp', {});
    setStudyId(studyId);
    bumpRevision();
    nav.openPage(studyId, 'replace');
    return studyId;
  } catch (error) {
    notify(
      { message: `English study could not be set up: ${errorMessage(error)}`, tone: 'error' },
      12_000,
    );
    return null;
  }
}

export function StudySetupDialog() {
  const collectKbd = useShortcutKbd('collect');
  const shown = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
  );
  const [busy, setBusy] = useState(false);
  if (!shown) return null;
  return (
    <Dialog
      label="English study"
      heading
      onClose={() => set(false)}
      testId="study-setup"
      width={480}
    >
      <div className={styles.body}>
        <div className={styles.icon} aria-hidden="true">
          📘
        </div>
        <p>A place for topic pages, the phrases you collect from them, and one list to review.</p>
        <ul className={styles.list}>
          <li>
            A <b>Topics</b> database: one page per topic, your clusters inside it.
          </li>
          <li>
            {collectKbd !== null ? (
              <>
                Select a phrase and press <Kbd>{collectKbd}</Kbd> to collect it with its sentence.
              </>
            ) : (
              <>Select a phrase and choose Collect in the right-click menu to keep it.</>
            )}
          </li>
          <li>
            Every phrase in <b>Vocabulary</b>, with its meaning, notes and where you met it.
          </li>
        </ul>
      </div>
      <div className={dialogStyles.footer}>
        <Button variant="text" onClick={() => set(false)}>
          Cancel
        </Button>
        <Button
          variant="primary"
          data-testid="study-setup-confirm"
          disabled={busy}
          autoFocus
          onClick={() => {
            setBusy(true);
            void setUpStudy().then((studyId) => {
              setBusy(false);
              if (studyId) set(false);
            });
          }}
        >
          Set up English study
        </Button>
      </div>
    </Dialog>
  );
}
