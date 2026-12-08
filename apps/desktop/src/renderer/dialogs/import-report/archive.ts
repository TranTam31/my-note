// The native archive (ARCHITECTURE.md §11.3): export everything, and open an archive as a new
// workspace, then offer to switch to it. The main process shows the dialogs; this side only
// says what is happening and what came of it.
import { call, errorMessage } from '../../services/bridge';
import { dismiss, notify } from '../../services/notices';

let busy = false;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function withProgress<T>(message: string, run: () => Promise<T>): Promise<T | null> {
  if (busy) return null;
  busy = true;
  let progress: number | null = null;
  try {
    const pending = run();
    progress = notify({ message }, 30 * 60 * 1000);
    return await pending;
  } finally {
    if (progress !== null) dismiss(progress);
    busy = false;
  }
}

/** Export everything as a MyNote archive. */
export async function exportArchive(): Promise<void> {
  try {
    const result = await withProgress('Exporting the workspace…', () => call('archive.export', {}));
    if (!result?.saved) return;
    notify(
      {
        message: `Exported ${plural(result.pages, 'page')} and ${plural(result.assets, 'file')} to ${result.name}.`,
      },
      10_000,
    );
  } catch (error) {
    notify({ message: `Export failed: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  }
}

/** Open a MyNote archive as a new workspace, then offer to switch to it. */
export async function openArchive(): Promise<void> {
  try {
    const opened = await withProgress('Checking and opening the archive…', () =>
      call('archive.open', {}),
    );
    if (!opened) return;
    notify(
      {
        message: `The archive is now a new workspace in “${opened.folder}”, with ${plural(opened.pages, 'page')}.`,
        action: {
          label: 'Switch to it',
          run: () => {
            call('workspace.switch', { token: opened.token }).catch((error: unknown) =>
              notify(
                { message: `Could not switch: ${errorMessage(error)}`, tone: 'error' },
                12_000,
              ),
            );
          },
        },
      },
      60_000,
    );
  } catch (error) {
    notify(
      { message: `The archive could not be opened: ${errorMessage(error)}`, tone: 'error' },
      15_000,
    );
  }
}
