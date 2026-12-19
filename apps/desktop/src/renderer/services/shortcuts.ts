// Keyboard shortcuts in effect (ARCHITECTURE.md §9.5). The main process stores the keys changed
// on this device; this store holds them for the app-wide key handler (`shell/App.tsx`), the
// labels beside commands and Settings › Shortcuts.
import { useSyncExternalStore } from 'react';
import {
  chordOf,
  chordParts,
  commandsFor,
  resolveBindings,
  shortcutLabel,
  SHORTCUT_COMMANDS,
  type KeyPress,
  type ShortcutBindings,
  type ShortcutCommand,
  type ShortcutOverrides,
} from '../../shared/shortcuts';
import { call, request } from './bridge';

let overrides: ShortcutOverrides = {};
let bindings: ShortcutBindings = resolveBindings();
let recording = false;
const listeners = new Set<() => void>();

function set(next: ShortcutOverrides): void {
  overrides = next;
  bindings = resolveBindings(next);
  for (const listener of [...listeners]) listener();
}

/** Reads the keys changed on this device; the defaults stand when the main process cannot answer. */
export async function loadShortcuts(): Promise<void> {
  const result = await request('shortcuts.get', {});
  if (result.ok) set(result.value);
}

/** Uses the new keys at once, then saves them; a failed save puts the previous keys back. */
export async function saveShortcuts(next: ShortcutOverrides): Promise<void> {
  const previous = overrides;
  set(next);
  try {
    set(await call('shortcuts.set', { overrides: next }));
  } catch (failure) {
    set(previous);
    throw failure;
  }
}

export function getShortcutOverrides(): ShortcutOverrides {
  return overrides;
}

export function getShortcutBindings(): ShortcutBindings {
  return bindings;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useShortcutOverrides(): ShortcutOverrides {
  return useSyncExternalStore(subscribe, () => overrides);
}

export function useShortcutBindings(): ShortcutBindings {
  return useSyncExternalStore(subscribe, () => bindings);
}

/** A command's first key as shown ("Ctrl+K"), or null when it has none. */
export function useShortcutLabel(command: ShortcutCommand): string | null {
  return shortcutLabel(useShortcutBindings(), command);
}

/** A command's first key for a `Kbd` ("Ctrl K"), or null when it has none. */
export function useShortcutKbd(command: ShortcutCommand): string | null {
  const first = useShortcutBindings()[command][0];
  return first === undefined ? null : chordParts(first).join(' ');
}

/** A command's first key as shown, read once (a menu being built); undefined when it has none. */
export function shortcutHint(command: ShortcutCommand): string | undefined {
  return shortcutLabel(bindings, command) ?? undefined;
}

/** "Search (Ctrl+K)", or "Search" when the command has no key. */
export function withShortcut(text: string, label: string | null): string {
  return label === null ? text : `${text} (${label})`;
}

/**
 * While Settings is taking a new key, the app-wide handler leaves every key alone, so the key
 * being set does not also run its command.
 */
export function setRecordingShortcut(on: boolean): void {
  recording = on;
}

export function isRecordingShortcut(): boolean {
  return recording;
}

/** A DOM key event under the names the shortcut rules read. */
export function pressOf(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>,
): KeyPress {
  return {
    key: event.key,
    code: event.code,
    ctrl: event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    meta: event.metaKey,
  };
}

/** Whether a key event is one of a command's keys. */
export function isShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>,
  command: ShortcutCommand,
): boolean {
  const chord = chordOf(pressOf(event));
  return chord !== null && bindings[command].includes(chord);
}

/** The command a key press runs with this kind of tab active, or null. */
export function commandForPress(press: KeyPress, webTabActive: boolean): ShortcutCommand | null {
  const chord = chordOf(press);
  if (chord === null) return null;
  return (
    commandsFor(bindings, chord).find((command) => {
      const when = SHORTCUT_COMMANDS[command].when;
      return when === 'any' || when === (webTabActive ? 'webTab' : 'noteTab');
    }) ?? null
  );
}
