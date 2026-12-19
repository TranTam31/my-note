// Keyboard shortcuts (ARCHITECTURE.md §9.5, PLAN.md P13.9): the app-wide commands, their default
// keys, the keys that cannot be given to them, and how a key press is matched. Shared by the
// renderer (the app-wide key handler, Settings › Shortcuts, labels) and the main process (keys
// pressed in a web tab's page). Pure, so it is unit-tested.
//
// A key is written as a chord: modifiers in a fixed order, then the key's `code` (its place on
// the keyboard, which a modifier never changes, unlike `key`): `Ctrl+Shift+KeyX`, `F3`,
// `Alt+ArrowLeft`. The Windows key counts as Ctrl, as it always has in MyNote.

/** Which tab must be active for a command to act; commands of different tabs may share a key. */
export type ShortcutWhen = 'any' | 'noteTab' | 'webTab';

/**
 * What happens to the key when a web tab's page has the focus: passed to MyNote's window
 * (`forward`), handled by the main process for that page (`main`: zoom, history, translate), or
 * left to the page (`page`).
 */
export type ShortcutInWebPages = 'forward' | 'main' | 'page';

export type ShortcutGroup = 'Tabs' | 'Navigation' | 'Find' | 'Zoom' | 'English study';

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  'Tabs',
  'Navigation',
  'Find',
  'Zoom',
  'English study',
];

interface CommandSpec {
  label: string;
  group: ShortcutGroup;
  /** The keys out of the box, most familiar first. A changed command has one key or none. */
  defaults: readonly string[];
  when: ShortcutWhen;
  inWebPages: ShortcutInWebPages;
}

const tabByPosition = (n: number): CommandSpec => ({
  label: `Go to tab ${n}`,
  group: 'Tabs',
  defaults: [`Ctrl+Digit${n}`],
  when: 'any',
  inWebPages: 'forward',
});

/** Every command a key can be given to, in the order Settings lists them. */
export const SHORTCUT_COMMANDS = {
  newTab: {
    label: 'New tab',
    group: 'Tabs',
    defaults: ['Ctrl+KeyT'],
    when: 'any',
    inWebPages: 'forward',
  },
  closeTab: {
    label: 'Close tab',
    group: 'Tabs',
    defaults: ['Ctrl+KeyW'],
    when: 'any',
    inWebPages: 'forward',
  },
  reopenTab: {
    label: 'Reopen closed tab',
    group: 'Tabs',
    defaults: ['Ctrl+Shift+KeyT'],
    when: 'any',
    inWebPages: 'forward',
  },
  nextTab: {
    label: 'Next tab',
    group: 'Tabs',
    defaults: ['Ctrl+Tab'],
    when: 'any',
    inWebPages: 'forward',
  },
  previousTab: {
    label: 'Previous tab',
    group: 'Tabs',
    defaults: ['Ctrl+Shift+Tab'],
    when: 'any',
    inWebPages: 'forward',
  },
  tab1: tabByPosition(1),
  tab2: tabByPosition(2),
  tab3: tabByPosition(3),
  tab4: tabByPosition(4),
  tab5: tabByPosition(5),
  tab6: tabByPosition(6),
  tab7: tabByPosition(7),
  tab8: tabByPosition(8),
  lastTab: {
    label: 'Go to last tab',
    group: 'Tabs',
    defaults: ['Ctrl+Digit9'],
    when: 'any',
    inWebPages: 'forward',
  },
  search: {
    label: 'Search',
    group: 'Navigation',
    defaults: ['Ctrl+KeyK', 'Ctrl+KeyP'],
    when: 'any',
    inWebPages: 'forward',
  },
  back: {
    label: 'Back',
    group: 'Navigation',
    defaults: ['Alt+ArrowLeft'],
    when: 'any',
    inWebPages: 'main',
  },
  forward: {
    label: 'Forward',
    group: 'Navigation',
    defaults: ['Alt+ArrowRight'],
    when: 'any',
    inWebPages: 'main',
  },
  today: {
    label: 'Journal: today',
    group: 'Navigation',
    defaults: ['Ctrl+KeyJ'],
    when: 'any',
    inWebPages: 'page',
  },
  toggleSidebar: {
    label: 'Show or hide the sidebar',
    group: 'Navigation',
    defaults: ['Ctrl+Backslash'],
    when: 'any',
    inWebPages: 'forward',
  },
  focusAddress: {
    label: 'Address bar (web tabs)',
    group: 'Navigation',
    defaults: ['Ctrl+KeyL'],
    when: 'webTab',
    inWebPages: 'forward',
  },
  lockNow: {
    label: 'Lock now (note tabs)',
    group: 'Navigation',
    defaults: ['Ctrl+KeyL'],
    when: 'noteTab',
    inWebPages: 'page',
  },
  settings: {
    label: 'Settings',
    group: 'Navigation',
    defaults: ['Ctrl+Comma'],
    when: 'any',
    inWebPages: 'forward',
  },
  find: {
    label: 'Find in page',
    group: 'Find',
    defaults: ['Ctrl+KeyF'],
    when: 'any',
    inWebPages: 'forward',
  },
  findNext: {
    label: 'Next match',
    group: 'Find',
    defaults: ['F3', 'Ctrl+KeyG'],
    when: 'any',
    inWebPages: 'forward',
  },
  findPrevious: {
    label: 'Previous match',
    group: 'Find',
    defaults: ['Shift+F3', 'Ctrl+Shift+KeyG'],
    when: 'any',
    inWebPages: 'forward',
  },
  zoomIn: {
    label: 'Zoom in',
    group: 'Zoom',
    defaults: ['Ctrl+Equal', 'Ctrl+Shift+Equal', 'Ctrl+NumpadAdd'],
    when: 'any',
    inWebPages: 'main',
  },
  zoomOut: {
    label: 'Zoom out',
    group: 'Zoom',
    defaults: ['Ctrl+Minus', 'Ctrl+Shift+Minus', 'Ctrl+NumpadSubtract'],
    when: 'any',
    inWebPages: 'main',
  },
  zoomReset: {
    label: 'Actual size',
    group: 'Zoom',
    defaults: ['Ctrl+Digit0', 'Ctrl+Numpad0'],
    when: 'any',
    inWebPages: 'main',
  },
  translate: {
    label: 'Translate the selection',
    group: 'English study',
    defaults: ['Ctrl+Shift+KeyX'],
    when: 'any',
    inWebPages: 'main',
  },
  collect: {
    label: 'Collect the selected phrase',
    group: 'English study',
    defaults: ['Ctrl+Shift+KeyC'],
    when: 'any',
    inWebPages: 'page',
  },
} as const satisfies Record<string, CommandSpec>;

export type ShortcutCommand = keyof typeof SHORTCUT_COMMANDS;

export const SHORTCUT_COMMAND_IDS = Object.keys(SHORTCUT_COMMANDS) as ShortcutCommand[];

export function commandInfo(command: ShortcutCommand): CommandSpec {
  return SHORTCUT_COMMANDS[command];
}

/**
 * Keys that belong to something no setting changes: editing, the editor's own commands, the find
 * box's toggles and the window. Never given to a command, so a changed key cannot take them away.
 */
export const FIXED_CHORDS: ReadonlyMap<string, string> = new Map([
  ['Ctrl+KeyA', 'Select all'],
  ['Ctrl+KeyC', 'Copy'],
  ['Ctrl+KeyX', 'Cut'],
  ['Ctrl+KeyV', 'Paste'],
  ['Ctrl+Shift+KeyV', 'Paste as plain text'],
  ['Ctrl+KeyZ', 'Undo'],
  ['Ctrl+KeyY', 'Redo'],
  ['Ctrl+Shift+KeyZ', 'Redo'],
  ['Ctrl+KeyB', 'Bold'],
  ['Ctrl+KeyI', 'Italic'],
  ['Ctrl+KeyU', 'Underline'],
  ['Ctrl+Shift+KeyS', 'Strikethrough'],
  ['Ctrl+KeyE', 'Inline code'],
  ['Ctrl+Shift+KeyE', 'Inline equation'],
  ['Ctrl+Shift+KeyH', 'Last text or highlight colour'],
  ['Ctrl+KeyD', 'Duplicate blocks'],
  ['Ctrl+Slash', 'Block menu'],
  ['Ctrl+Enter', 'Open in a new tab, or toggle'],
  ['Ctrl+Shift+KeyD', 'Edit topics (Journal)'],
  ['Ctrl+Alt+Digit0', 'Turn into text'],
  ...[1, 2, 3, 4, 5, 6].map((n) => [`Ctrl+Alt+Digit${n}`, `Turn into heading ${n}`] as const),
  ['Ctrl+Alt+KeyC', 'Turn into code'],
  ['Ctrl+Alt+KeyQ', 'Turn into quote'],
  ['Ctrl+Shift+Digit6', 'Turn into toggle list'],
  ['Ctrl+Shift+Digit7', 'Turn into numbered list'],
  ['Ctrl+Shift+Digit8', 'Turn into bulleted list'],
  ['Ctrl+Shift+Digit9', 'Turn into to-do list'],
  ['Ctrl+Shift+ArrowUp', 'Move blocks up'],
  ['Ctrl+Shift+ArrowDown', 'Move blocks down'],
  ['Ctrl+Shift+ArrowLeft', 'Select by word, or move blocks between columns'],
  ['Ctrl+Shift+ArrowRight', 'Select by word, or move blocks between columns'],
  ['Ctrl+ArrowLeft', 'Move by word'],
  ['Ctrl+ArrowRight', 'Move by word'],
  ['Ctrl+ArrowUp', 'Move by paragraph'],
  ['Ctrl+ArrowDown', 'Move by paragraph'],
  ['Ctrl+Home', 'Go to the start'],
  ['Ctrl+End', 'Go to the end'],
  ['Ctrl+Shift+Home', 'Select to the start'],
  ['Ctrl+Shift+End', 'Select to the end'],
  ['Ctrl+Backspace', 'Delete a word'],
  ['Ctrl+Delete', 'Delete a word'],
  ['Ctrl+Alt+ArrowLeft', 'Previous week or month (Journal)'],
  ['Ctrl+Alt+ArrowRight', 'Next week or month (Journal)'],
  ['Alt+KeyC', 'Match case (find box)'],
  ['Alt+KeyW', 'Match whole word (find box)'],
  ['Alt+KeyA', 'Match accents (find box)'],
  ['Alt+F4', 'Close the window'],
  ['Ctrl+KeyR', 'Reload (web tabs)'],
  ['F5', 'Reload (web tabs)'],
  ['F12', 'Developer tools'],
  ['Ctrl+Shift+KeyI', 'Developer tools'],
]);

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const DIGITS = '0123456789'.split('');

/** Keys other than letters, digits and function keys, with how Settings shows them. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  Tab: 'Tab',
  Enter: 'Enter',
  Space: 'Space',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
};

/** Every `code` a chord may name, with its label. */
const KEY_LABELS: ReadonlyMap<string, string> = new Map([
  ...LETTERS.map((l) => [`Key${l}`, l] as const),
  ...DIGITS.map((d) => [`Digit${d}`, d] as const),
  ...DIGITS.map((d) => [`Numpad${d}`, `Num ${d}`] as const),
  ...Array.from({ length: 24 }, (_, i) => [`F${i + 1}`, `F${i + 1}`] as const),
  ...Object.entries(NAMED_KEYS),
]);

/** `key` values that tell the `code` when an event carries none (a synthetic one). */
const CODE_FOR_KEY: Readonly<Record<string, string>> = {
  '-': 'Minus',
  _: 'Minus',
  '=': 'Equal',
  '+': 'Equal',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '`': 'Backquote',
  ' ': 'Space',
  Esc: 'Escape',
};

/** What a chord is read from: a DOM `KeyboardEvent`, or Electron's `Input` mapped to these names. */
export interface KeyPress {
  key: string;
  code: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS']);

/** The key's `code`, from `key` when the event has none; null for keys a chord cannot name. */
function codeOf(press: Pick<KeyPress, 'key' | 'code'>): string | null {
  if (KEY_LABELS.has(press.code)) return press.code;
  if (press.code !== '' && press.code !== 'Unidentified') return null;
  const key = press.key;
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (KEY_LABELS.has(key)) return key;
  return CODE_FOR_KEY[key] ?? null;
}

/** Whether only modifiers are down: a shortcut being typed, not yet a chord. */
export function isModifierOnly(press: Pick<KeyPress, 'key'>): boolean {
  return MODIFIER_KEYS.has(press.key);
}

/** The chord a key press makes, or null (a modifier alone, or a key a chord cannot name). */
export function chordOf(press: KeyPress): string | null {
  if (isModifierOnly(press)) return null;
  const code = codeOf(press);
  if (code === null) return null;
  return [
    ...(press.ctrl || press.meta ? ['Ctrl'] : []),
    ...(press.alt ? ['Alt'] : []),
    ...(press.shift ? ['Shift'] : []),
    code,
  ].join('+');
}

/** The modifiers held, as Settings shows them while a key is being typed: "Ctrl+Shift+". */
export function modifiersLabel(press: Omit<KeyPress, 'key' | 'code'>): string {
  return [
    ...(press.ctrl || press.meta ? ['Ctrl'] : []),
    ...(press.alt ? ['Alt'] : []),
    ...(press.shift ? ['Shift'] : []),
  ]
    .map((m) => `${m}+`)
    .join('');
}

const CHORD = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Za-z0-9]+)$/;

/** Whether a string is a chord as written here (modifiers in order, a known code). */
export function isChord(value: string): boolean {
  const match = CHORD.exec(value);
  return match !== null && KEY_LABELS.has(match[4]!);
}

/** A chord's keys as shown, one by one: `['Ctrl', 'Shift', 'X']`. */
export function chordParts(chord: string): string[] {
  const match = CHORD.exec(chord);
  if (!match) return [chord];
  const modifiers = [match[1] && 'Ctrl', match[2] && 'Alt', match[3] && 'Shift'].filter(
    (part): part is string => Boolean(part),
  );
  return [...modifiers, KEY_LABELS.get(match[4]!) ?? match[4]!];
}

/** "Ctrl+Shift+X", "Alt+←", "Ctrl+\\": how a chord is shown in text. */
export function chordLabel(chord: string): string {
  return chordParts(chord).join('+');
}

export type ChordProblem =
  { kind: 'needsModifier' } | { kind: 'fixed'; label: string } | { kind: 'unknown' };

/**
 * Why a chord cannot be given to a command, or null. A chord needs Ctrl or Alt (typing would
 * otherwise trigger it), except the function keys, and may not be one of the fixed keys.
 */
export function chordProblem(chord: string): ChordProblem | null {
  const match = CHORD.exec(chord);
  if (!match || !KEY_LABELS.has(match[4]!)) return { kind: 'unknown' };
  const fixed = FIXED_CHORDS.get(chord);
  if (fixed !== undefined) return { kind: 'fixed', label: fixed };
  const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(match[4]!);
  if (!match[1] && !match[2] && !functionKey) return { kind: 'needsModifier' };
  return null;
}

/** The keys changed from the defaults: a command's one key, or none (`[]`). Stored per device. */
export type ShortcutOverrides = Partial<Record<ShortcutCommand, string[]>>;

/** Every command's keys in effect. */
export type ShortcutBindings = Record<ShortcutCommand, readonly string[]>;

/** The defaults with the overrides laid over them; broken entries are ignored. */
export function resolveBindings(overrides: ShortcutOverrides = {}): ShortcutBindings {
  const bindings = {} as Record<ShortcutCommand, readonly string[]>;
  for (const id of SHORTCUT_COMMAND_IDS) {
    const own = overrides[id];
    bindings[id] =
      own !== undefined && own.every((chord) => chordProblem(chord) === null)
        ? own
        : SHORTCUT_COMMANDS[id].defaults;
  }
  return bindings;
}

/** Whether two commands can both be active at once, so they may not share a key. */
export function canMeet(a: ShortcutCommand, b: ShortcutCommand): boolean {
  const x = SHORTCUT_COMMANDS[a].when;
  const y = SHORTCUT_COMMANDS[b].when;
  return x === 'any' || y === 'any' || x === y;
}

/** The commands other than `command` that would also answer `chord`. */
export function conflictsOf(
  bindings: ShortcutBindings,
  command: ShortcutCommand,
  chord: string,
): ShortcutCommand[] {
  return SHORTCUT_COMMAND_IDS.filter(
    (other) => other !== command && canMeet(command, other) && bindings[other].includes(chord),
  );
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((chord, i) => chord === b[i]);
}

/**
 * The overrides after giving `chord` (null: no key) to `command`. Commands that would answer the
 * same chord lose it, keeping their other keys. Entries equal to the defaults are dropped.
 */
export function assignChord(
  overrides: ShortcutOverrides,
  command: ShortcutCommand,
  chord: string | null,
): ShortcutOverrides {
  const bindings = resolveBindings(overrides);
  const next: Record<string, readonly string[]> = { ...bindings, [command]: chord ? [chord] : [] };
  if (chord) {
    for (const other of conflictsOf(bindings, command, chord)) {
      next[other] = bindings[other].filter((c) => c !== chord);
    }
  }
  return normalizeOverrides(next as ShortcutBindings);
}

/** The overrides after putting `command` back to its default keys (which it may take back). */
export function resetCommand(
  overrides: ShortcutOverrides,
  command: ShortcutCommand,
): ShortcutOverrides {
  const bindings = resolveBindings(overrides);
  const defaults = SHORTCUT_COMMANDS[command].defaults;
  const next: Record<string, readonly string[]> = { ...bindings, [command]: defaults };
  for (const chord of defaults) {
    for (const other of conflictsOf(bindings, command, chord)) {
      next[other] = next[other]!.filter((c) => c !== chord);
    }
  }
  return normalizeOverrides(next as ShortcutBindings);
}

/** Only what differs from the defaults, for storing. */
export function normalizeOverrides(bindings: Partial<ShortcutBindings>): ShortcutOverrides {
  const overrides: ShortcutOverrides = {};
  for (const id of SHORTCUT_COMMAND_IDS) {
    const keys = bindings[id];
    if (keys !== undefined && !sameKeys(keys, SHORTCUT_COMMANDS[id].defaults)) {
      overrides[id] = [...keys];
    }
  }
  return overrides;
}

/**
 * Whether the overrides can be stored: known commands, valid chords, no more keys than one or the
 * command's defaults (what is left of them after another command took one), and no two commands
 * that can be active at once answering the same chord.
 */
export function overridesProblem(overrides: Record<string, readonly string[]>): string | null {
  for (const [id, keys] of Object.entries(overrides)) {
    if (!(id in SHORTCUT_COMMANDS)) return `unknown command ${id}`;
    const most = Math.max(1, SHORTCUT_COMMANDS[id as ShortcutCommand].defaults.length);
    if (keys.length > most || new Set(keys).size !== keys.length) return `${id} has too many keys`;
    for (const chord of keys) {
      if (chordProblem(chord) !== null) return `${chord} cannot be a shortcut`;
    }
  }
  const bindings = resolveBindings(overrides as ShortcutOverrides);
  for (const id of SHORTCUT_COMMAND_IDS) {
    for (const chord of bindings[id]) {
      if (conflictsOf(bindings, id, chord).length > 0) return `${chord} is used twice`;
    }
  }
  return null;
}

/** The commands that answer a chord, in table order (several only when their tabs differ). */
export function commandsFor(bindings: ShortcutBindings, chord: string): ShortcutCommand[] {
  return SHORTCUT_COMMAND_IDS.filter((id) => bindings[id].includes(chord));
}

/** Whether a key press is one of a command's keys. */
export function pressMatches(
  bindings: ShortcutBindings,
  command: ShortcutCommand,
  press: KeyPress,
): boolean {
  const chord = chordOf(press);
  return chord !== null && bindings[command].includes(chord);
}

/** The first key of a command as shown ("Ctrl+K"), or null when it has none. */
export function shortcutLabel(bindings: ShortcutBindings, command: ShortcutCommand): string | null {
  const first = bindings[command][0];
  return first === undefined ? null : chordLabel(first);
}
