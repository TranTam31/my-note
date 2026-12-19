// Keyboard shortcuts (ARCHITECTURE.md §9.5): the command table, how a key press becomes a chord,
// which chords a command may take, and how changes move keys between commands.
import { describe, expect, it } from 'vitest';
import {
  assignChord,
  canMeet,
  chordLabel,
  chordOf,
  chordProblem,
  commandsFor,
  conflictsOf,
  FIXED_CHORDS,
  isChord,
  modifiersLabel,
  normalizeOverrides,
  overridesProblem,
  resetCommand,
  resolveBindings,
  shortcutLabel,
  SHORTCUT_COMMAND_IDS,
  SHORTCUT_COMMANDS,
  SHORTCUT_GROUPS,
  type KeyPress,
} from '../../../apps/desktop/src/shared/shortcuts';

const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  ctrl: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
});

describe('the command table', () => {
  it('gives every command a group, a label and default keys that are valid chords', () => {
    for (const id of SHORTCUT_COMMAND_IDS) {
      const info = SHORTCUT_COMMANDS[id];
      expect(SHORTCUT_GROUPS).toContain(info.group);
      expect(info.label.length).toBeGreaterThan(0);
      for (const chord of info.defaults) expect(chordProblem(chord), `${id} ${chord}`).toBeNull();
    }
  });

  it('has no default key that two commands active at once share', () => {
    expect(overridesProblem({})).toBeNull();
  });

  it('lets the address bar and the lock share Ctrl+L, as they act in different tabs', () => {
    const defaults = resolveBindings();
    expect(commandsFor(defaults, 'Ctrl+KeyL')).toEqual(['focusAddress', 'lockNow']);
    expect(canMeet('focusAddress', 'lockNow')).toBe(false);
    expect(canMeet('focusAddress', 'search')).toBe(true);
  });

  it('keeps the keys MyNote has always had', () => {
    const defaults = resolveBindings();
    expect(defaults.search).toEqual(['Ctrl+KeyK', 'Ctrl+KeyP']);
    expect(defaults.toggleSidebar).toEqual(['Ctrl+Backslash']);
    expect(defaults.findPrevious).toEqual(['Shift+F3', 'Ctrl+Shift+KeyG']);
    expect(defaults.tab8).toEqual(['Ctrl+Digit8']);
    expect(defaults.translate).toEqual(['Ctrl+Shift+KeyX']);
  });
});

describe('chordOf', () => {
  it('names the key by its place, with modifiers in a fixed order', () => {
    expect(chordOf(press('X', 'KeyX', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+KeyX');
    expect(chordOf(press('!', 'Digit1', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+Digit1');
    expect(chordOf(press('ArrowLeft', 'ArrowLeft', { alt: true }))).toBe('Alt+ArrowLeft');
    expect(chordOf(press('F3', 'F3'))).toBe('F3');
    expect(chordOf(press('k', 'KeyK', { meta: true }))).toBe('Ctrl+KeyK');
  });

  it('reads the key when an event carries no code (a synthetic one)', () => {
    expect(chordOf(press('t', '', { ctrl: true }))).toBe('Ctrl+KeyT');
    expect(chordOf(press('\\', '', { ctrl: true }))).toBe('Ctrl+Backslash');
    expect(chordOf(press('+', '', { ctrl: true }))).toBe('Ctrl+Equal');
    expect(chordOf(press('Tab', '', { ctrl: true }))).toBe('Ctrl+Tab');
  });

  it('is null for a modifier alone and for keys a chord cannot name', () => {
    expect(chordOf(press('Control', 'ControlLeft', { ctrl: true }))).toBeNull();
    expect(chordOf(press('Shift', 'ShiftRight', { shift: true }))).toBeNull();
    expect(chordOf(press('AudioVolumeUp', 'AudioVolumeUp'))).toBeNull();
  });

  it('shows held modifiers while a key is typed', () => {
    expect(modifiersLabel({ ctrl: true, shift: true, alt: false, meta: false })).toBe(
      'Ctrl+Shift+',
    );
    expect(modifiersLabel({ ctrl: false, shift: false, alt: false, meta: false })).toBe('');
  });
});

describe('chords as written and shown', () => {
  it('accepts modifiers in order and known codes only', () => {
    expect(isChord('Ctrl+Alt+Shift+KeyQ')).toBe(true);
    expect(isChord('Shift+Ctrl+KeyQ')).toBe(false);
    expect(isChord('Ctrl+Q')).toBe(false);
    expect(isChord('Ctrl+')).toBe(false);
  });

  it('shows keys as people read them', () => {
    expect(chordLabel('Ctrl+Shift+KeyX')).toBe('Ctrl+Shift+X');
    expect(chordLabel('Ctrl+Backslash')).toBe('Ctrl+\\');
    expect(chordLabel('Alt+ArrowLeft')).toBe('Alt+←');
    expect(chordLabel('Ctrl+NumpadAdd')).toBe('Ctrl+Num +');
    expect(shortcutLabel(resolveBindings(), 'search')).toBe('Ctrl+K');
    expect(shortcutLabel(resolveBindings({ search: [] }), 'search')).toBeNull();
  });
});

describe('chordProblem', () => {
  it('wants Ctrl or Alt, except on a function key', () => {
    expect(chordProblem('KeyK')).toEqual({ kind: 'needsModifier' });
    expect(chordProblem('Shift+KeyK')).toEqual({ kind: 'needsModifier' });
    expect(chordProblem('Escape')).toEqual({ kind: 'needsModifier' });
    expect(chordProblem('Alt+KeyK')).toBeNull();
    expect(chordProblem('F8')).toBeNull();
    expect(chordProblem('Shift+F8')).toBeNull();
  });

  it('refuses the keys that belong to editing and the window', () => {
    for (const chord of ['Ctrl+KeyC', 'Ctrl+KeyZ', 'Ctrl+KeyB', 'Ctrl+Shift+ArrowUp', 'F5']) {
      expect(chordProblem(chord)).toEqual({ kind: 'fixed', label: FIXED_CHORDS.get(chord) });
    }
  });

  it('refuses what is not a chord', () => {
    expect(chordProblem('Ctrl+Nothing')).toEqual({ kind: 'unknown' });
  });
});

describe('changing keys', () => {
  it('gives a command one key and stores only what differs from the defaults', () => {
    const overrides = assignChord({}, 'search', 'Alt+KeyS');
    expect(overrides).toEqual({ search: ['Alt+KeyS'] });
    expect(resolveBindings(overrides).search).toEqual(['Alt+KeyS']);
    expect(resolveBindings(overrides).newTab).toEqual(['Ctrl+KeyT']);
  });

  it('removes a key with null', () => {
    expect(assignChord({}, 'today', null)).toEqual({ today: [] });
    expect(resolveBindings({ today: [] }).today).toEqual([]);
  });

  it('takes a used key from the other command, which keeps its other keys', () => {
    const bindings = resolveBindings();
    expect(conflictsOf(bindings, 'today', 'Ctrl+KeyK')).toEqual(['search']);
    const overrides = assignChord({}, 'today', 'Ctrl+KeyK');
    expect(overrides).toEqual({ today: ['Ctrl+KeyK'], search: ['Ctrl+KeyP'] });
    expect(overridesProblem(overrides)).toBeNull();
  });

  it('takes Ctrl+L from both tab kinds only where they can meet', () => {
    // Search acts in every tab: it takes the key from the address bar and from the lock.
    expect(assignChord({}, 'search', 'Ctrl+KeyL')).toEqual({
      search: ['Ctrl+KeyL'],
      focusAddress: [],
      lockNow: [],
    });
    // The lock acts in note tabs only: the address bar keeps the key.
    expect(conflictsOf(resolveBindings({ lockNow: [] }), 'lockNow', 'Ctrl+KeyL')).toEqual([]);
  });

  it('puts a command back to its defaults, taking them back from whoever had them', () => {
    const moved = assignChord({}, 'today', 'Ctrl+KeyK');
    const back = resetCommand(moved, 'search');
    expect(resolveBindings(back).search).toEqual(['Ctrl+KeyK', 'Ctrl+KeyP']);
    expect(resolveBindings(back).today).toEqual([]);
    expect(overridesProblem(back)).toBeNull();
    expect(resetCommand({ today: ['F8'] }, 'today')).toEqual({});
  });

  it('drops entries that equal the defaults', () => {
    expect(normalizeOverrides({ search: ['Ctrl+KeyK', 'Ctrl+KeyP'], today: ['F8'] })).toEqual({
      today: ['F8'],
    });
  });
});

describe('overridesProblem', () => {
  it('refuses unknown commands, too many keys, bad chords and shared keys', () => {
    expect(overridesProblem({ nothing: ['F8'] })).toMatch(/unknown/);
    expect(overridesProblem({ today: ['F8', 'F9'] })).toMatch(/too many/);
    expect(overridesProblem({ zoomIn: ['F8', 'F8'] })).toMatch(/too many/);
    expect(overridesProblem({ today: ['Ctrl+KeyC'] })).toMatch(/cannot be a shortcut/);
    expect(overridesProblem({ today: ['Ctrl+KeyK'] })).toMatch(/used twice/);
  });

  it('accepts what is left of a command’s defaults after another took one', () => {
    expect(overridesProblem({ zoomIn: ['Ctrl+Equal', 'Ctrl+NumpadAdd'] })).toBeNull();
  });
});

describe('resolveBindings', () => {
  it('ignores a stored entry that is no longer valid', () => {
    expect(resolveBindings({ today: ['Ctrl+KeyC'] }).today).toEqual(['Ctrl+KeyJ']);
  });
});
