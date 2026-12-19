// Keyboard shortcuts changed on this device (ARCHITECTURE.md §9.5): kept under `shortcuts` in
// `settings.json`, only the keys that differ from the defaults. The main process holds them
// because a web tab's page is its own `WebContents`: its keys reach `web-tabs.ts` first.
import { z } from 'zod';
import {
  isChord,
  normalizeOverrides,
  overridesProblem,
  resolveBindings,
  SHORTCUT_COMMAND_IDS,
  type ShortcutBindings,
  type ShortcutOverrides,
} from '../shared/shortcuts';

/** Overrides as stored and as `shortcuts.set` takes them. */
export const shortcutOverridesSchema = z
  .partialRecord(z.enum(SHORTCUT_COMMAND_IDS), z.array(z.string().refine(isChord)).max(3))
  .superRefine((overrides, context) => {
    const problem = overridesProblem(overrides as Record<string, string[]>);
    if (problem !== null) context.addIssue({ code: 'custom', message: problem });
  });

export interface ShortcutsOptions {
  stored(): ShortcutOverrides | undefined;
  save(overrides: ShortcutOverrides | undefined): void;
}

export class Shortcuts {
  private overrides: ShortcutOverrides | null = null;
  private resolved: ShortcutBindings | null = null;

  constructor(private readonly options: ShortcutsOptions) {}

  /** The changed keys; read from the settings the first time they are needed. */
  get(): ShortcutOverrides {
    if (this.overrides === null) {
      let stored: ShortcutOverrides | undefined;
      try {
        stored = this.options.stored();
      } catch {
        // A broken settings file must not take the keys away: the defaults stand.
        stored = undefined;
      }
      this.overrides = stored ?? {};
    }
    return this.overrides;
  }

  /** Every command's keys in effect. */
  bindings(): ShortcutBindings {
    this.resolved ??= resolveBindings(this.get());
    return this.resolved;
  }

  /** Replaces the changed keys (validated by the bridge) and saves them. */
  set(overrides: ShortcutOverrides): ShortcutOverrides {
    const next = normalizeOverrides(resolveBindings(overrides));
    this.overrides = next;
    this.resolved = null;
    this.options.save(Object.keys(next).length > 0 ? next : undefined);
    return next;
  }
}
