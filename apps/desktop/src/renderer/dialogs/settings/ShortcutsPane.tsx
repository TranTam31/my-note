// Settings › Shortcuts (ARCHITECTURE.md §9.5, PLAN.md P13.9): the app-wide commands and their
// keys on this device. A click on a key takes the next key pressed; a key another command uses is
// offered to this one (the other loses it), and keys that belong to editing are refused.
import { Fragment, useEffect, useEffectEvent, useState } from 'react';
import {
  assignChord,
  chordLabel,
  chordOf,
  chordParts,
  chordProblem,
  commandInfo,
  conflictsOf,
  isModifierOnly,
  modifiersLabel,
  resetCommand,
  SHORTCUT_COMMAND_IDS,
  SHORTCUT_GROUPS,
  type ShortcutCommand,
  type ShortcutOverrides,
} from '../../../shared/shortcuts';
import { errorMessage } from '../../services/bridge';
import {
  pressOf,
  saveShortcuts,
  setRecordingShortcut,
  useShortcutBindings,
  useShortcutOverrides,
} from '../../services/shortcuts';
import { Button } from '../../ui/button/Button';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import styles from './SettingsDialog.module.css';
import own from './ShortcutsPane.module.css';

/** What the row under a command says after a key was pressed for it. */
type Notice =
  | { kind: 'problem'; command: ShortcutCommand; text: string }
  | { kind: 'conflict'; command: ShortcutCommand; chord: string; others: ShortcutCommand[] };

function KeyChips({ keys }: { keys: readonly string[] }) {
  if (keys.length === 0) return <span className={own.none}>None</span>;
  return (
    <>
      {keys.map((chord, i) => (
        <Fragment key={chord}>
          {i > 0 && <span className={own.or}>or</span>}
          <span className={own.chord}>
            {chordParts(chord).map((part, j) => (
              <kbd key={j}>{part}</kbd>
            ))}
          </span>
        </Fragment>
      ))}
    </>
  );
}

function names(commands: readonly ShortcutCommand[]): string {
  return commands.map((command) => commandInfo(command).label).join(' and ');
}

export function ShortcutsPane() {
  const overrides = useShortcutOverrides();
  const bindings = useShortcutBindings();
  const [recording, setRecording] = useState<ShortcutCommand | null>(null);
  const [held, setHeld] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = (next: ShortcutOverrides) => {
    setError(null);
    saveShortcuts(next).catch((failure: unknown) => setError(errorMessage(failure)));
  };

  const start = (command: ShortcutCommand) => {
    setNotice(null);
    setHeld('');
    setRecording(command);
  };

  const stop = () => {
    setRecording(null);
    setHeld('');
  };

  /** A key pressed while `command` waits for its new key. */
  const onRecordedKey = useEffectEvent((command: ShortcutCommand, event: KeyboardEvent) => {
    if (event.isComposing) return;
    const press = pressOf(event);
    if (
      event.key === 'Escape' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.metaKey
    ) {
      stop();
      return;
    }
    if (isModifierOnly(press)) {
      setHeld(modifiersLabel(press));
      return;
    }
    stop();
    const chord = chordOf(press);
    if (chord === null) {
      setNotice({ kind: 'problem', command, text: 'That key cannot be a shortcut.' });
      return;
    }
    const problem = chordProblem(chord);
    if (problem !== null) {
      setNotice({
        kind: 'problem',
        command,
        text:
          problem.kind === 'fixed'
            ? `${chordLabel(chord)} is used for ${problem.label}, which cannot be changed.`
            : problem.kind === 'needsModifier'
              ? 'Use Ctrl or Alt with a key, or a function key (F1 to F24).'
              : 'That key cannot be a shortcut.',
      });
      return;
    }
    const keys = bindings[command];
    if (keys.length === 1 && keys[0] === chord) return;
    const others = conflictsOf(bindings, command, chord);
    if (others.length > 0) {
      setNotice({ kind: 'conflict', command, chord, others });
      return;
    }
    save(assignChord(overrides, command, chord));
  });

  useEffect(() => {
    if (recording === null) return;
    setRecordingShortcut(true);
    const command = recording;
    const end = () => {
      setRecording(null);
      setHeld('');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // Every key goes to the recorder: not to the app's shortcuts, the dialog or the button.
      event.preventDefault();
      event.stopPropagation();
      onRecordedKey(command, event);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setHeld(modifiersLabel(pressOf(event)));
    };
    // A press anywhere else, or leaving the window, gives up on the new key.
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('[data-recording]'))) end();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', end);
    return () => {
      setRecordingShortcut(false);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', end);
    };
  }, [recording]);

  const changed = Object.keys(overrides).length > 0;

  return (
    <div className={styles.pane} data-testid="settings-shortcuts-pane">
      <h3 className={styles.title}>Shortcuts</h3>
      <p className={styles.intro}>
        This computer only. Click a shortcut, then press the new keys; Esc cancels. Keys for editing
        text and blocks stay as they are.
      </p>
      {error && (
        <div className={`${styles.callout} ${styles.calloutDanger}`} role="alert">
          <Icon name="warn" size={15} />
          {error}
        </div>
      )}
      {SHORTCUT_GROUPS.map((group) => (
        <section key={group} className={own.section} aria-label={group}>
          <h4 className={own.heading}>{group}</h4>
          <div className={styles.group}>
            {SHORTCUT_COMMAND_IDS.filter((id) => commandInfo(id).group === group).map((id) => {
              const info = commandInfo(id);
              const keys = bindings[id];
              const isRecording = recording === id;
              const rowNotice = notice?.command === id ? notice : null;
              return (
                <div key={id} data-testid={`shortcut-row-${id}`}>
                  <div className={`${styles.row} ${own.row}`}>
                    <div className={styles.rowText}>
                      <div className={styles.rowTitle}>{info.label}</div>
                    </div>
                    <button
                      type="button"
                      className={own.keys}
                      aria-label={`Change the shortcut for ${info.label}`}
                      aria-pressed={isRecording}
                      data-recording={isRecording ? '' : undefined}
                      data-testid={`shortcut-key-${id}`}
                      onClick={() => (isRecording ? setRecording(null) : start(id))}
                    >
                      {isRecording ? (
                        <span className={own.waiting}>{held ? `${held}…` : 'Press keys…'}</span>
                      ) : (
                        <KeyChips keys={keys} />
                      )}
                    </button>
                    <span className={own.actions}>
                      {overrides[id] !== undefined && (
                        <IconButton
                          icon="restore"
                          label={`Reset ${info.label} to its default`}
                          data-testid={`shortcut-reset-${id}`}
                          onClick={() => {
                            setNotice(null);
                            save(resetCommand(overrides, id));
                          }}
                        />
                      )}
                      {keys.length > 0 && (
                        <IconButton
                          icon="x"
                          label={`Remove the shortcut for ${info.label}`}
                          data-testid={`shortcut-remove-${id}`}
                          onClick={() => {
                            setNotice(null);
                            save(assignChord(overrides, id, null));
                          }}
                        />
                      )}
                    </span>
                  </div>
                  {rowNotice?.kind === 'problem' && (
                    <p className={own.message} role="alert" data-testid="shortcut-message">
                      {rowNotice.text}
                    </p>
                  )}
                  {rowNotice?.kind === 'conflict' && (
                    <div className={own.message} role="alert" data-testid="shortcut-message">
                      <span>
                        {chordLabel(rowNotice.chord)} is used by {names(rowNotice.others)}. Use it
                        for {info.label} instead?
                      </span>
                      <span className={own.messageActions}>
                        <Button
                          size="small"
                          variant="primary"
                          data-testid="shortcut-conflict-accept"
                          onClick={() => {
                            setNotice(null);
                            save(assignChord(overrides, id, rowNotice.chord));
                          }}
                        >
                          Use for {info.label}
                        </Button>
                        <Button
                          size="small"
                          data-testid="shortcut-conflict-cancel"
                          onClick={() => setNotice(null)}
                        >
                          Cancel
                        </Button>
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <div className={own.footer}>
        <Button
          disabled={!changed}
          data-testid="shortcuts-reset-all"
          onClick={() => {
            setNotice(null);
            save({});
          }}
        >
          Reset all shortcuts
        </Button>
      </div>
    </div>
  );
}
