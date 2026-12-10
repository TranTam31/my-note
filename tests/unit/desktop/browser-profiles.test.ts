// Open link as a browser profile (PLAN.md P12.1): reading `Local State`, the names shown, the
// command line, and tokens. Samples are written by hand; no real profile is read.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BROWSERS,
  BrowserProfiles,
  argbColor,
  launchArgs,
  parseLocalState,
  profileDisplayName,
  type OpenedInBrowser,
} from '../../../apps/desktop/src/main/browser-profiles';

const chrome = BROWSERS.find((browser) => browser.id === 'chrome')!;
const edge = BROWSERS.find((browser) => browser.id === 'edge')!;

function localState(cache: Record<string, unknown>): string {
  return JSON.stringify({ profile: { info_cache: cache, profiles_order: Object.keys(cache) } });
}

describe('profile names and colours', () => {
  it('puts the given name before a profile name of its own, as Chrome does', () => {
    expect(profileDisplayName({ name: 'Work', gaia_given_name: 'Ana' }, 'Profile 1')).toBe(
      'Ana (Work)',
    );
    expect(profileDisplayName({ name: 'Ana', gaia_given_name: 'Ana' }, 'Default')).toBe('Ana');
    expect(profileDisplayName({ name: 'Music' }, 'Profile 2')).toBe('Music');
    expect(
      profileDisplayName(
        { name: 'Person 1', is_using_default_name: true, gaia_name: 'Ana Lee' },
        'Default',
      ),
    ).toBe('Ana Lee');
    expect(profileDisplayName({}, 'Profile 7')).toBe('Profile 7');
  });

  it('never shows the account email', () => {
    const name = profileDisplayName(
      { name: 'Person 1', is_using_default_name: true, user_name: 'someone@example.com' },
      'Default',
    );
    expect(name).not.toContain('@');
  });

  it('reads signed ARGB integers as colours', () => {
    expect(argbColor(-16_777_216)).toBe('#000000');
    expect(argbColor(-1)).toBe('#ffffff');
    expect(argbColor(0xff2f80d1 | 0)).toBe('#2f80d1');
    expect(argbColor('red')).toBeNull();
    expect(argbColor(1.5)).toBeNull();
  });
});

describe('Local State', () => {
  it('lists profiles sorted by name, skipping hidden ones and odd folder names', () => {
    const profiles = parseLocalState(
      localState({
        Default: { name: 'Personal', profile_highlight_color: 0xffe0453a | 0 },
        'Profile 1': { name: 'Work' },
        'Profile 2': { name: 'Hidden', is_omitted_from_profile_list: true },
        'Profile 3': { name: 'Guest', is_ephemeral: true },
        '..\\..\\Windows': { name: 'Escape' },
        'Profile 4': { name: 'Music' },
      }),
    );
    expect(profiles.map((profile) => [profile.dir, profile.name])).toEqual([
      ['Profile 4', 'Music'],
      ['Default', 'Personal'],
      ['Profile 1', 'Work'],
    ]);
    expect(profiles.find((profile) => profile.dir === 'Default')?.color).toBe('#e0453a');
    expect(profiles.every((profile) => /^#[0-9a-f]{6}$/.test(profile.color))).toBe(true);
  });

  it('gives nothing for broken or unexpected files', () => {
    expect(parseLocalState('')).toEqual([]);
    expect(parseLocalState('{not json')).toEqual([]);
    expect(parseLocalState('null')).toEqual([]);
    expect(parseLocalState(JSON.stringify({ profile: { info_cache: [] } }))).toEqual([]);
    expect(parseLocalState(JSON.stringify({ profile: {} }))).toEqual([]);
  });
});

describe('command line', () => {
  it('names the profile folder, then the address as its own argument', () => {
    expect(launchArgs(chrome, { dir: 'Profile 3' }, 'https://example.com/')).toEqual([
      '--profile-directory=Profile 3',
      'https://example.com/',
    ]);
    expect(launchArgs(chrome, 'private', 'https://example.com/')).toEqual([
      '--incognito',
      'https://example.com/',
    ]);
    expect(launchArgs(edge, 'private', 'https://example.com/')).toEqual([
      '--inprivate',
      'https://example.com/',
    ]);
  });
});

describe('listing and opening (test builds record)', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = '';
  });

  function fakeLocalAppData(): string {
    root = mkdtempSync(join(tmpdir(), 'mynote-test-browsers-'));
    const userData = join(root, 'Google', 'Chrome', 'User Data');
    mkdirSync(join(userData, 'Profile 1'), { recursive: true });
    writeFileSync(
      join(userData, 'Local State'),
      localState({ Default: { name: 'Personal' }, 'Profile 1': { name: 'Work' } }),
    );
    // A signed-in profile's photo, and a file that only claims to be one.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    writeFileSync(join(userData, 'Profile 1', 'Google Profile Picture.png'), png);
    mkdirSync(join(userData, 'Default'));
    writeFileSync(join(userData, 'Default', 'Google Profile Picture.png'), 'not a png');
    return root;
  }

  it('lists only browsers with a profile list, with pictures and fresh tokens', async () => {
    const record: OpenedInBrowser[] = [];
    const browsers = new BrowserProfiles({
      env: { localAppData: fakeLocalAppData(), programFiles: [] },
      record,
    });
    const [first, ...rest] = await browsers.list();
    expect(rest).toEqual([]);
    expect(first?.name).toBe('Chrome');
    expect(first?.profiles.map((profile) => profile.name)).toEqual(['Personal', 'Work']);
    expect(first?.profiles[0]?.picture).toBeUndefined();
    expect(first?.profiles[1]?.picture).toMatch(/^data:image\/png;base64,/);
    expect(first?.private.label).toBe('Incognito window');
    expect(JSON.stringify(first)).not.toContain('Profile 1');

    expect(browsers.open(first!.profiles[1]!.token, 'https://example.com/a')).toEqual({
      ok: true,
      value: null,
    });
    expect(browsers.open(first!.private.token, 'https://example.com/b').ok).toBe(true);
    expect(record).toEqual([
      { browser: 'chrome', profile: 'Work', url: 'https://example.com/a' },
      { browser: 'chrome', profile: 'private', url: 'https://example.com/b' },
    ]);
  });

  it('refuses addresses that are not web links, and tokens from an older listing', async () => {
    const record: OpenedInBrowser[] = [];
    const browsers = new BrowserProfiles({
      env: { localAppData: fakeLocalAppData(), programFiles: [] },
      record,
    });
    const [first] = await browsers.list();
    const token = first!.profiles[0]!.token;
    expect(browsers.open(token, 'file:///C:/Windows/notepad.exe').ok).toBe(false);
    expect(browsers.open(token, 'javascript:alert(1)').ok).toBe(false);
    await browsers.list();
    expect(browsers.open(token, 'https://example.com/').ok).toBe(false);
    expect(browsers.open('not-a-token', 'https://example.com/').ok).toBe(false);
    expect(record).toEqual([]);
  });

  it('lists nothing without a profile folder or a browser to start', async () => {
    expect(
      await new BrowserProfiles({ env: { localAppData: undefined, programFiles: [] } }).list(),
    ).toEqual([]);
    // Not a test build: the executable must exist, and here it does not.
    const browsers = new BrowserProfiles({
      env: { localAppData: fakeLocalAppData(), programFiles: [join(root, 'nowhere')] },
      registryPath: () => Promise.resolve(null),
    });
    expect(await browsers.list()).toEqual([]);
  });
});
