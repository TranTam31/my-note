// Typed text in a web tab (PLAN.md P12.2): addresses open, words search, other schemes are refused.
import { describe, expect, it } from 'vitest';
import {
  displayAddress,
  isWebTabUrl,
  readTypedAddress,
  WEB_SEARCH_URL,
} from '../../../packages/model/src/index';

describe('readTypedAddress', () => {
  it('opens full http and https addresses as typed', () => {
    expect(readTypedAddress('https://lessons.example/bai-giang-1')).toEqual({
      kind: 'url',
      url: 'https://lessons.example/bai-giang-1',
    });
    expect(readTypedAddress('  http://news.example  ')).toEqual({
      kind: 'url',
      url: 'http://news.example/',
    });
  });

  it('adds https to a bare domain and http to localhost and IP addresses', () => {
    expect(readTypedAddress('news.example/bai-viet?x=1')).toEqual({
      kind: 'url',
      url: 'https://news.example/bai-viet?x=1',
    });
    expect(readTypedAddress('vi.wikipedia.org')).toEqual({
      kind: 'url',
      url: 'https://vi.wikipedia.org/',
    });
    expect(readTypedAddress('localhost:5174/x')).toEqual({
      kind: 'url',
      url: 'http://localhost:5174/x',
    });
    expect(readTypedAddress('127.0.0.1:8080')).toEqual({
      kind: 'url',
      url: 'http://127.0.0.1:8080/',
    });
    expect(readTypedAddress('docs.example:8443/a')).toEqual({
      kind: 'url',
      url: 'https://docs.example:8443/a',
    });
  });

  it('searches the web for words and for text that is not a host', () => {
    expect(readTypedAddress('tiếng Việt có dấu')).toEqual({
      kind: 'search',
      url: WEB_SEARCH_URL + encodeURIComponent('tiếng Việt có dấu'),
      query: 'tiếng Việt có dấu',
    });
    expect(readTypedAddress('electron')).toMatchObject({ kind: 'search', query: 'electron' });
    expect(readTypedAddress('c++: pointers')).toMatchObject({ kind: 'search' });
    expect(readTypedAddress('1.5')).toMatchObject({ kind: 'search' });
  });

  it('refuses every scheme other than http and https', () => {
    for (const [text, scheme] of [
      ['file:///C:/Windows/win.ini', 'file'],
      ['javascript:alert(1)', 'javascript'],
      ['mynote-asset://asset/abc', 'mynote-asset'],
      ['mynote://block/abc', 'mynote'],
      ['zoommtg://zoom.us/join', 'zoommtg'],
      ['data:text/html,hi', 'data'],
      ['about:blank', 'about'],
    ] as const) {
      expect(readTypedAddress(text)).toEqual({ kind: 'refused', scheme });
    }
  });

  it('ignores empty text', () => {
    expect(readTypedAddress('   ')).toBeNull();
  });
});

describe('isWebTabUrl', () => {
  it('accepts only http and https addresses with a host', () => {
    expect(isWebTabUrl('https://news.example/')).toBe(true);
    expect(isWebTabUrl('http://127.0.0.1:3000/')).toBe(true);
    expect(isWebTabUrl('file:///C:/x')).toBe(false);
    expect(isWebTabUrl('https://user:pw@news.example/')).toBe(false);
    expect(isWebTabUrl('news.example')).toBe(false);
  });
});

describe('displayAddress', () => {
  it('splits the host from the rest of the address', () => {
    expect(displayAddress('https://news.example/bai-viet?x=1#top')).toEqual({
      host: 'news.example',
      rest: '/bai-viet?x=1#top',
    });
    expect(displayAddress('https://news.example/')).toEqual({ host: 'news.example', rest: '' });
    expect(displayAddress('http://localhost:5174/')).toEqual({ host: 'localhost:5174', rest: '' });
  });
});
