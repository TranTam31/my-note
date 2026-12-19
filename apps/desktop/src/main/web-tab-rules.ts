// Rules for web tabs (PLAN.md P12.2) that need no Electron, so they are unit-tested.
import {
  chordOf,
  commandsFor,
  SHORTCUT_COMMANDS,
  type KeyPress,
  type ShortcutBindings,
  type ShortcutCommand,
} from '../shared/shortcuts';

/** The parts of Electron's `Input` the shortcut rule reads. */
export interface KeyInput {
  key: string;
  code: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

/** Electron's key input under the names the shortcut rules read. */
export function pressOf(input: KeyInput): KeyPress {
  return {
    key: input.key,
    code: input.code,
    ctrl: input.control,
    meta: input.meta,
    alt: input.alt,
    shift: input.shift,
  };
}

/** Chrome's user agent: the app's and Electron's own tokens removed, so sites see plain Chrome. */
export function chromeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?!Chrome\/|Safari\/|AppleWebKit\/|Mozilla\/)[^\s()]+\/[^\s()]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** A request a web tab's page may make: the web, and in-memory data. */
export function isWebTabRequest(raw: string): boolean {
  let protocol: string;
  try {
    protocol = new URL(raw).protocol;
  } catch {
    return false;
  }
  return ['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:'].includes(protocol);
}

export const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** What a key pressed in a web page is for MyNote (§9.5). */
export type WebPageKey = { kind: 'main'; command: ShortcutCommand } | { kind: 'forward' };

/**
 * What MyNote does with a key pressed in a web page, from the keys in effect: a command the main
 * process carries out for the page (zoom, history, translate), a key passed to MyNote's window
 * (tabs, search, sidebar, settings, the address bar, find), or null when the page keeps it.
 * Commands that act only in note tabs never take a key from a page.
 */
export function webPageKey(input: KeyInput, bindings: ShortcutBindings): WebPageKey | null {
  const chord = chordOf(pressOf(input));
  if (chord === null) return null;
  const commands = commandsFor(bindings, chord).filter(
    (command) => SHORTCUT_COMMANDS[command].when !== 'noteTab',
  );
  const main = commands.find((command) => SHORTCUT_COMMANDS[command].inWebPages === 'main');
  if (main) return { kind: 'main', command: main };
  if (commands.some((command) => SHORTCUT_COMMANDS[command].inWebPages === 'forward')) {
    return { kind: 'forward' };
  }
  return null;
}
