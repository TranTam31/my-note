// One temporary folder per end-to-end run. Every profile and scratch folder the tests make with
// `os.tmpdir()` goes inside it, since `TEMP` and `TMP` point there (Node and the launched app read
// them, and Playwright's workers inherit them), and the whole folder is deleted when the run ends.
// A test that reuses a profile, a failed close or a crash can no longer leave folders behind;
// only a run that is killed leaves its one folder.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function globalSetup(): () => void {
  const runDir = mkdtempSync(join(tmpdir(), 'mynote-e2e-run-'));
  process.env.TEMP = runDir;
  process.env.TMP = runDir;
  return () => {
    try {
      rmSync(runDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      // A file an app process still holds: the folder stays, and the next cleanup takes it.
      console.warn(`Could not delete the run's temporary folder ${runDir}:`, error);
    }
  };
}
