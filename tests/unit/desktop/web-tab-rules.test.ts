// Web tabs (PLAN.md P12.2): what a page may request, the user agent sites see, and the keys a page
// passes on to MyNote.
import { describe, expect, it } from 'vitest';
import {
  chromeUserAgent,
  isWebTabRequest,
  webPageKey,
} from '../../../apps/desktop/src/main/web-tab-rules';
import { resolveBindings } from '../../../apps/desktop/src/shared/shortcuts';

describe('chromeUserAgent', () => {
  it("removes the app's and Electron's tokens and keeps Chrome's", () => {
    const electron =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) MyNote/0.1.0 Chrome/142.0.7444.59 Electron/39.2.0 Safari/537.36';
    expect(chromeUserAgent(electron)).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36',
    );
  });
});

describe('isWebTabRequest', () => {
  it('allows the web and in-memory data only', () => {
    for (const url of [
      'https://news.example/a.js',
      'http://127.0.0.1:3000/',
      'wss://live.example/socket',
      'data:image/png;base64,AA==',
      'blob:https://news.example/1234',
    ]) {
      expect(isWebTabRequest(url)).toBe(true);
    }
    for (const url of [
      'file:///C:/Windows/win.ini',
      'mynote-asset://asset/abc',
      'chrome://settings',
      'devtools://devtools/bundled/inspector.html',
      'zoommtg://zoom.us/join',
      'not a url',
    ]) {
      expect(isWebTabRequest(url)).toBe(false);
    }
  });
});

describe('webPageKey', () => {
  const key = (
    k: string,
    code: string,
    mods: Partial<{ control: boolean; meta: boolean; alt: boolean; shift: boolean }> = {},
  ) => ({ key: k, code, control: false, meta: false, alt: false, shift: false, ...mods });
  const defaults = resolveBindings();

  it('passes on the tab, search, sidebar, settings and address keys', () => {
    for (const [k, code] of [
      ['t', 'KeyT'],
      ['w', 'KeyW'],
      ['Tab', 'Tab'],
      ['l', 'KeyL'],
      ['k', 'KeyK'],
      ['p', 'KeyP'],
      [',', 'Comma'],
      ['\\', 'Backslash'],
      ['1', 'Digit1'],
      ['9', 'Digit9'],
    ] as const) {
      expect(webPageKey(key(k, code, { control: true }), defaults)).toEqual({ kind: 'forward' });
    }
    expect(webPageKey(key('T', 'KeyT', { control: true, shift: true }), defaults)).toEqual({
      kind: 'forward',
    });
  });

  it('passes on the find keys (PLAN.md P13.5): Ctrl+F, Ctrl+G and F3', () => {
    for (const [k, code] of [
      ['f', 'KeyF'],
      ['g', 'KeyG'],
    ] as const) {
      expect(webPageKey(key(k, code, { control: true }), defaults)).toEqual({ kind: 'forward' });
    }
    expect(webPageKey(key('F3', 'F3'), defaults)).toEqual({ kind: 'forward' });
    expect(webPageKey(key('F3', 'F3', { shift: true }), defaults)).toEqual({ kind: 'forward' });
    expect(webPageKey(key('F3', 'F3', { alt: true }), defaults)).toBeNull();
  });

  it('carries out zoom, history and translate for the page itself', () => {
    expect(webPageKey(key('=', 'Equal', { control: true }), defaults)).toEqual({
      kind: 'main',
      command: 'zoomIn',
    });
    expect(webPageKey(key('+', 'Equal', { control: true, shift: true }), defaults)).toEqual({
      kind: 'main',
      command: 'zoomIn',
    });
    expect(webPageKey(key('ArrowLeft', 'ArrowLeft', { alt: true }), defaults)).toEqual({
      kind: 'main',
      command: 'back',
    });
    expect(webPageKey(key('X', 'KeyX', { control: true, shift: true }), defaults)).toEqual({
      kind: 'main',
      command: 'translate',
    });
  });

  it('leaves the page its own keys, collecting and Ctrl+J included', () => {
    expect(webPageKey(key('c', 'KeyC', { control: true }), defaults)).toBeNull();
    expect(webPageKey(key('f', 'KeyF'), defaults)).toBeNull();
    expect(webPageKey(key('F4', 'F4'), defaults)).toBeNull();
    expect(webPageKey(key('t', 'KeyT', { control: true, alt: true }), defaults)).toBeNull();
    expect(webPageKey(key('C', 'KeyC', { control: true, shift: true }), defaults)).toBeNull();
    expect(webPageKey(key('j', 'KeyJ', { control: true }), defaults)).toBeNull();
  });

  it('follows changed keys: a moved command takes its new key and gives the old one back', () => {
    const bindings = resolveBindings({ search: ['Alt+KeyS'], zoomIn: ['F8'] });
    expect(webPageKey(key('s', 'KeyS', { alt: true }), bindings)).toEqual({ kind: 'forward' });
    expect(webPageKey(key('k', 'KeyK', { control: true }), bindings)).toBeNull();
    expect(webPageKey(key('F8', 'F8'), bindings)).toEqual({ kind: 'main', command: 'zoomIn' });
    expect(webPageKey(key('=', 'Equal', { control: true }), bindings)).toBeNull();
  });

  it('never takes a key for a command that acts only in note tabs', () => {
    const bindings = resolveBindings({ focusAddress: [], lockNow: ['Ctrl+KeyL'] });
    expect(webPageKey(key('l', 'KeyL', { control: true }), bindings)).toBeNull();
  });
});
