// Saved sites of the web tabs' start page (PLAN.md P12.3): added after the others, edited,
// reordered and removed, each in one transaction; only web addresses, and icons that are stored
// files. The workspace check runs when each test ends.
import { describe, expect, it } from 'vitest';
import {
  addSite,
  listSites,
  moveSite,
  removeSite,
  StoreError,
  storeAssetBytes,
  updateSite,
} from '@mynote/store';
import { openTestWorkspace } from '../../helpers/workspace';

const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

const titles = (sites: { title: string }[]) => sites.map((site) => site.title);

describe('saved sites', () => {
  it('adds sites in order, with a name from the host when none is given', () => {
    const { ws } = openTestWorkspace();
    expect(listSites(ws.db)).toEqual([]);
    const icon = storeAssetBytes(ws, { bytes: RED_PNG, source: 'site' });
    const lessons = addSite(ws.db, {
      url: ' https://lessons.example/bai-giang-1 ',
      title: '  Bài   giảng ',
      iconAssetId: icon.id,
    });
    expect(lessons).toMatchObject({
      url: 'https://lessons.example/bai-giang-1',
      title: 'Bài giảng',
      iconAssetId: icon.id,
    });
    addSite(ws.db, { url: 'https://www.news.example/', title: '' });
    expect(listSites(ws.db)).toEqual([
      lessons,
      expect.objectContaining({ title: 'news.example', iconAssetId: null }),
    ]);
    expect(icon.source).toBe('site');
  });

  it('refuses addresses that are not http or https, and icons that are not stored', () => {
    const { ws } = openTestWorkspace();
    for (const url of [
      'file:///C:/Windows/win.ini',
      'javascript:alert(1)',
      'mynote-asset://asset/x',
    ]) {
      expect(() => addSite(ws.db, { url, title: 'x' })).toThrow(StoreError);
    }
    expect(() =>
      addSite(ws.db, { url: 'https://a.example/', title: 'A', iconAssetId: 'missing' }),
    ).toThrow(/icon/);
    expect(listSites(ws.db)).toEqual([]);
  });

  it('edits the address, the name and the icon', () => {
    const { ws } = openTestWorkspace();
    const site = addSite(ws.db, { url: 'https://a.example/', title: 'A' });
    const icon = storeAssetBytes(ws, { bytes: RED_PNG, source: 'site' });
    const edited = updateSite(ws.db, {
      id: site.id,
      url: 'https://b.example/start',
      title: 'B',
      iconAssetId: icon.id,
    });
    expect(edited).toEqual({
      id: site.id,
      url: 'https://b.example/start',
      title: 'B',
      iconAssetId: icon.id,
    });
    expect(updateSite(ws.db, { id: site.id, iconAssetId: null }).iconAssetId).toBeNull();
    expect(updateSite(ws.db, { id: site.id, title: ' ' }).title).toBe('b.example');
    expect(() => updateSite(ws.db, { id: site.id, url: 'ftp://b.example/' })).toThrow(StoreError);
    expect(() => updateSite(ws.db, { id: 'gone', title: 'x' })).toThrow(/no longer exists/);
  });

  it('moves a site before another or to the end, and removes one', () => {
    const { ws } = openTestWorkspace();
    const [a, b, c] = ['A', 'B', 'C'].map((title) =>
      addSite(ws.db, { url: `https://${title.toLowerCase()}.example/`, title }),
    );
    expect(titles(moveSite(ws.db, { id: c!.id, beforeId: a!.id }))).toEqual(['C', 'A', 'B']);
    expect(titles(moveSite(ws.db, { id: c!.id, beforeId: b!.id }))).toEqual(['A', 'C', 'B']);
    expect(titles(moveSite(ws.db, { id: a!.id, beforeId: null }))).toEqual(['C', 'B', 'A']);
    expect(titles(moveSite(ws.db, { id: a!.id, beforeId: a!.id }))).toEqual(['C', 'B', 'A']);
    removeSite(ws.db, b!.id);
    expect(titles(listSites(ws.db))).toEqual(['C', 'A']);
    expect(() => removeSite(ws.db, b!.id)).toThrow(/no longer exists/);
    expect(() => moveSite(ws.db, { id: a!.id, beforeId: b!.id })).toThrow(/no longer exists/);
  });
});
