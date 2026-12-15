import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatBlockLink } from '@mynote/model';
import { afterEach, describe, expect, it } from 'vitest';
import { validateRequest } from '../../../apps/desktop/src/main/bridge-validation';
import { DeepLinkRouter } from '../../../apps/desktop/src/main/deep-links';
import { UiStateStore } from '../../../apps/desktop/src/main/ui-state';
import type { DeepLinkEvent, TabSession } from '../../../apps/desktop/src/shared/bridge';

const WS = '0b6c3c64-8f0e-4b8a-9d55-1f6c1c3e9a10';
const OTHER = '9f1e2d3c-4b5a-4968-8776-5a4b3c2d1e0f';
const BLOCK = '5d2f0a4e-3b1c-4f7e-8a6d-2c9b7e1f4a33';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function router() {
  const delivered: DeepLinkEvent[] = [];
  const instance = new DeepLinkRouter({
    workspaceId: () => Promise.resolve(WS),
    deliver: (event) => delivered.push(event),
  });
  return { instance, delivered };
}

describe('deep links (§9.1)', () => {
  it('queues links until the renderer is ready, then delivers them in order', async () => {
    const { instance, delivered } = router();
    instance.handleArgv(['MyNote.exe', formatBlockLink(WS, BLOCK)]);
    await flush();
    expect(delivered).toEqual([]);
    instance.markReady();
    await flush();
    expect(delivered).toEqual([{ kind: 'open', blockId: BLOCK }]);
    instance.handleArgv(['MyNote.exe', '--flag', formatBlockLink(WS, BLOCK)]);
    await flush();
    expect(delivered).toHaveLength(2);
  });

  it('refuses links to another workspace and ignores malformed ones', async () => {
    const { instance, delivered } = router();
    instance.markReady();
    instance.handleArgv(['MyNote.exe', formatBlockLink(OTHER, BLOCK)]);
    instance.handleArgv(['MyNote.exe', `${formatBlockLink(WS, BLOCK)}?path=C:\\Windows`]);
    instance.handleArgv(['MyNote.exe']);
    await flush();
    expect(delivered).toEqual([{ kind: 'foreign' }]);
  });

  it('queues again while the window reloads', async () => {
    const { instance, delivered } = router();
    instance.markReady();
    instance.markNotReady();
    instance.handleArgv([formatBlockLink(WS, BLOCK)]);
    await flush();
    expect(delivered).toEqual([]);
    instance.markReady();
    await flush();
    expect(delivered).toHaveLength(1);
  });
});

describe('tab session file (§9.2)', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  const session: TabSession = {
    tabs: [
      {
        id: BLOCK,
        back: [{ main: OTHER }],
        current: { main: WS, peek: OTHER, scroll: { main: 120, peek: 4 } },
        forward: [],
      },
    ],
    activeTabId: BLOCK,
    peekWidth: 520,
  };

  it('keeps one session per workspace and ignores what no longer validates', () => {
    dir = mkdtempSync(join(tmpdir(), 'mynote-test-ui-'));
    const file = join(dir, 'ui-state.json');
    const store = new UiStateStore(file);
    expect(store.load(WS)).toBeNull();
    store.save(WS, session);
    store.save(OTHER, { ...session, peekWidth: 600 });
    expect(store.load(WS)).toEqual(session);
    expect(store.load(OTHER)?.peekWidth).toBe(600);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object).sort()).toEqual(
      [WS, OTHER].sort(),
    );

    writeFileSync(file, JSON.stringify({ [WS]: { tabs: [] } }));
    expect(store.load(WS)).toBeNull();
    writeFileSync(file, 'not json');
    expect(store.load(WS)).toBeNull();
  });

  it('keeps the theme setting beside the sessions (§9.3)', () => {
    dir = mkdtempSync(join(tmpdir(), 'mynote-test-ui-'));
    const file = join(dir, 'ui-state.json');
    const store = new UiStateStore(file);
    expect(store.loadTheme()).toBe('system');
    store.save(WS, session);
    store.saveTheme('dark');
    expect(store.loadTheme()).toBe('dark');
    expect(store.load(WS)).toEqual(session);
    store.save(WS, { ...session, peekWidth: 600 });
    expect(store.loadTheme()).toBe('dark');

    writeFileSync(file, JSON.stringify({ theme: 'sepia' }));
    expect(store.loadTheme()).toBe('system');

    expect(validateRequest('theme.set', { theme: 'light' }).ok).toBe(true);
    expect(validateRequest('theme.set', { theme: 'sepia' }).ok).toBe(false);
    expect(validateRequest('theme.set', { theme: 'dark', extra: 1 }).ok).toBe(false);
    expect(validateRequest('theme.get', {}).ok).toBe(true);
  });

  it('keeps the Journal’s Edited pages switch beside the sessions (PLAN.md P14.5)', () => {
    dir = mkdtempSync(join(tmpdir(), 'mynote-test-ui-'));
    const file = join(dir, 'ui-state.json');
    const store = new UiStateStore(file);
    expect(store.loadEditedPages()).toBe(false);
    store.save(WS, session);
    store.saveEditedPages(true);
    expect(store.loadEditedPages()).toBe(true);
    expect(store.load(WS)).toEqual(session);
    writeFileSync(file, JSON.stringify({ editedPages: 'yes' }));
    expect(store.loadEditedPages()).toBe(false);
  });

  it('keeps the zoom of note pages beside the sessions (PLAN.md P13.3)', () => {
    dir = mkdtempSync(join(tmpdir(), 'mynote-test-ui-'));
    const file = join(dir, 'ui-state.json');
    const store = new UiStateStore(file);
    expect(store.loadPageZoom()).toBe(1);
    store.save(WS, session);
    store.savePageZoom(1.25);
    expect(store.loadPageZoom()).toBe(1.25);
    expect(store.load(WS)).toEqual(session);
    store.saveTheme('dark');
    expect(store.loadPageZoom()).toBe(1.25);

    // A level that is not one of the steps (edited by hand) reads as 100 %.
    writeFileSync(file, JSON.stringify({ pageZoom: 1.2 }));
    expect(store.loadPageZoom()).toBe(1);
    writeFileSync(file, JSON.stringify({ pageZoom: 'big' }));
    expect(store.loadPageZoom()).toBe(1);
  });

  it('keeps the toggles of find and search beside the sessions (PLAN.md P13.5b)', () => {
    dir = mkdtempSync(join(tmpdir(), 'mynote-test-ui-'));
    const file = join(dir, 'ui-state.json');
    const store = new UiStateStore(file);
    const off = { matchCase: false, wholeWord: false, matchAccents: false };
    expect(store.loadFindOptions()).toEqual(off);
    store.save(WS, session);
    const on = { matchCase: true, wholeWord: false, matchAccents: true };
    store.saveFindOptions(on);
    expect(store.loadFindOptions()).toEqual(on);
    expect(store.load(WS)).toEqual(session);
    // Edited by hand into something else: all off.
    writeFileSync(file, JSON.stringify({ findOptions: { matchCase: 'yes' } }));
    expect(store.loadFindOptions()).toEqual(off);
  });

  it('validates sessions and positions at the bridge', () => {
    expect(validateRequest('uiState.save', { workspaceId: WS, session }).ok).toBe(true);
    const tooMuch = {
      ...session,
      tabs: [{ ...session.tabs[0]!, back: Array(51).fill({ main: WS }) }],
    };
    expect(validateRequest('uiState.save', { workspaceId: WS, session: tooMuch }).ok).toBe(false);
    expect(
      validateRequest('uiState.save', { workspaceId: WS, session: { ...session, path: 'x' } }).ok,
    ).toBe(false);
    expect(
      validateRequest('blocks.move', { id: BLOCK, parentId: WS, position: { after: OTHER } }).ok,
    ).toBe(true);
    expect(
      validateRequest('blocks.move', {
        id: BLOCK,
        parentId: WS,
        position: { after: OTHER, before: OTHER },
      }).ok,
    ).toBe(false);
    expect(validateRequest('pages.update', { id: BLOCK, icon: null }).ok).toBe(true);
    expect(validateRequest('pages.update', { id: BLOCK, icon: '' }).ok).toBe(false);
    expect(validateRequest('blocks.resolve', { ids: ['../x'] }).ok).toBe(false);
  });
});
