// Web tabs (PLAN.md P12.2): what a page may request, the user agent sites see, and the keys a page
// passes on to MyNote.
import { describe, expect, it } from 'vitest';
import {
  chromeUserAgent,
  isAppShortcut,
  isWebTabRequest,
} from '../../../apps/desktop/src/main/web-tab-rules';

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

describe('isAppShortcut', () => {
  const key = (k: string, mods: Partial<{ control: boolean; meta: boolean; alt: boolean }>) => ({
    key: k,
    control: false,
    meta: false,
    alt: false,
    ...mods,
  });

  it('passes on the tab, search, sidebar, settings and address keys', () => {
    for (const k of ['t', 'T', 'w', 'Tab', 'l', 'k', 'p', ',', '\\', '1', '9']) {
      expect(isAppShortcut(key(k, { control: true }))).toBe(true);
    }
  });

  it('passes on the find keys (PLAN.md P13.5): Ctrl+F, Ctrl+G and F3', () => {
    for (const k of ['f', 'F', 'g', 'G'])
      expect(isAppShortcut(key(k, { control: true }))).toBe(true);
    expect(isAppShortcut(key('F3', {}))).toBe(true);
    expect(isAppShortcut(key('F3', { alt: true }))).toBe(false);
  });

  it('leaves the page its own keys', () => {
    expect(isAppShortcut(key('c', { control: true }))).toBe(false);
    expect(isAppShortcut(key('f', {}))).toBe(false);
    expect(isAppShortcut(key('F4', {}))).toBe(false);
    expect(isAppShortcut(key('t', {}))).toBe(false);
    expect(isAppShortcut(key('t', { control: true, alt: true }))).toBe(false);
  });
});
