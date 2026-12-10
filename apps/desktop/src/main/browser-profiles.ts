// Opening a link in one of the computer's Chromium browsers, as a given profile (PLAN.md P12.1),
// the way Chrome's own "Open link as" does. Profiles are read from the browser's `Local State`
// each time the menu asks, and never stored. The renderer gets names, pictures and one-time
// tokens; paths, folder names and account emails stay in the main process. Plain Node (no
// Electron), so it is unit-tested.
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseWebUrl } from '@mynote/model';
import type { BridgeResult, BrowserChoice } from '../shared/bridge';

export type BrowserId = 'chrome' | 'edge' | 'brave';

interface BrowserKind {
  id: BrowserId;
  name: string;
  /** The profile folder under `%LOCALAPPDATA%`. */
  userData: string[];
  exe: string;
  /** Where the installer puts the executable, under Program Files, Program Files (x86) or `%LOCALAPPDATA%`. */
  install: string[];
  privateFlag: string;
  privateLabel: string;
}

export const BROWSERS: readonly BrowserKind[] = [
  {
    id: 'chrome',
    name: 'Chrome',
    userData: ['Google', 'Chrome', 'User Data'],
    exe: 'chrome.exe',
    install: ['Google', 'Chrome', 'Application'],
    privateFlag: '--incognito',
    privateLabel: 'Incognito window',
  },
  {
    id: 'edge',
    name: 'Edge',
    userData: ['Microsoft', 'Edge', 'User Data'],
    exe: 'msedge.exe',
    install: ['Microsoft', 'Edge', 'Application'],
    privateFlag: '--inprivate',
    privateLabel: 'InPrivate window',
  },
  {
    id: 'brave',
    name: 'Brave',
    userData: ['BraveSoftware', 'Brave-Browser', 'User Data'],
    exe: 'brave.exe',
    install: ['BraveSoftware', 'Brave-Browser', 'Application'],
    privateFlag: '--incognito',
    privateLabel: 'Private window',
  },
];

/** One profile as `Local State` describes it. */
export interface ProfileEntry {
  /** The profile's folder name (`Default`, `Profile 3`): stays in the main process. */
  dir: string;
  name: string;
  color: string;
}

const PALETTE = ['#d48a1c', '#e0453a', '#7b5cc9', '#2f9e6a', '#2f80d1', '#1f9aa6', '#c2477f'];
/** A profile's Google photo, when it is signed in. */
const PICTURE_FILE = 'Google Profile Picture.png';
const PICTURE_MAX_BYTES = 512 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Chrome stores colours as signed 32-bit ARGB integers. */
export function argbColor(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  const rgb = (value >>> 0) & 0xffffff;
  return `#${rgb.toString(16).padStart(6, '0')}`;
}

/**
 * The name Chrome's menus show: the profile's own name, after the person's given name when both
 * exist and differ ("Tâm (Work)"). The account's email is never used.
 */
export function profileDisplayName(info: Record<string, unknown>, dir: string): string {
  const name = text(info.name);
  const given = text(info.gaia_given_name) || text(info.gaia_name);
  if (info.is_using_default_name === true) return given || name || dir;
  if (given && name && given !== name) return `${given} (${name})`;
  return name || given || dir;
}

function paletteColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(hash) % PALETTE.length]!;
}

/** The profiles in a browser's `Local State` file, sorted by name; [] for anything unreadable. */
export function parseLocalState(source: string): ProfileEntry[] {
  let state: unknown;
  try {
    state = JSON.parse(source);
  } catch {
    return [];
  }
  const cache = (state as { profile?: { info_cache?: unknown } } | null)?.profile?.info_cache;
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) return [];
  const profiles: ProfileEntry[] = [];
  for (const [dir, raw] of Object.entries(cache as Record<string, unknown>)) {
    // A folder name is used as one command-line argument: never anything that could be a path.
    if (!/^[\w ().-]{1,64}$/.test(dir) || dir.includes('..')) continue;
    if (!raw || typeof raw !== 'object') continue;
    const info = raw as Record<string, unknown>;
    if (info.is_omitted_from_profile_list === true || info.is_ephemeral === true) continue;
    profiles.push({
      dir,
      name: profileDisplayName(info, dir),
      color:
        argbColor(info.profile_highlight_color) ??
        argbColor(info.default_avatar_fill_color) ??
        paletteColor(dir),
    });
  }
  return profiles.sort((a, b) => a.name.localeCompare(b.name));
}

/** The command line after the executable: a switch, then the address as its own argument. */
export function launchArgs(kind: BrowserKind, target: { dir: string } | 'private', url: string) {
  return [target === 'private' ? kind.privateFlag : `--profile-directory=${target.dir}`, url];
}

export interface BrowserEnv {
  localAppData: string | undefined;
  programFiles: readonly string[];
}

export interface BrowserProfileDeps {
  env: BrowserEnv;
  /** Where the executable is, from the registry's App Paths when it is not in a usual folder. */
  registryPath?(exe: string): Promise<string | null>;
  /** Test builds: record what would open instead of starting a browser. */
  record?: OpenedInBrowser[];
}

export interface OpenedInBrowser {
  browser: BrowserId;
  /** The profile's name as shown, or 'private'. */
  profile: string;
  url: string;
}

interface Launch {
  kind: BrowserKind;
  exe: string;
  target: { dir: string; name: string } | 'private';
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Reads `HKCU`/`HKLM\…\App Paths\<exe>` with reg.exe (fixed arguments, no shell). */
export function readRegistryAppPath(exe: string): Promise<string | null> {
  const query = (hive: string) =>
    new Promise<string | null>((resolve) => {
      execFile(
        'reg',
        [
          'query',
          `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`,
          '/ve',
        ],
        { windowsHide: true, timeout: 3_000 },
        (error, stdout) => {
          if (error) return resolve(null);
          const match = /REG_(?:EXPAND_)?SZ\s+(.+\.exe)\s*$/im.exec(stdout);
          resolve(match ? match[1]!.trim().replace(/^"|"$/g, '') : null);
        },
      );
    });
  return query('HKCU').then((found) => found ?? query('HKLM'));
}

export class BrowserProfiles {
  /** Tokens from the last listing; a new listing replaces them. */
  private launches = new Map<string, Launch>();

  constructor(private readonly deps: BrowserProfileDeps) {}

  private async findExe(kind: BrowserKind): Promise<string | null> {
    // Test builds never start a browser, so the executable does not have to exist.
    if (this.deps.record) return kind.exe;
    const roots = [...this.deps.env.programFiles, this.deps.env.localAppData].filter(
      (root): root is string => Boolean(root),
    );
    for (const root of roots) {
      const path = join(root, ...kind.install, kind.exe);
      if (await exists(path)) return path;
    }
    const registered = (await this.deps.registryPath?.(kind.exe)) ?? null;
    return registered && (await exists(registered)) ? registered : null;
  }

  private async picture(userData: string, dir: string): Promise<string | undefined> {
    try {
      const bytes = await readFile(join(userData, dir, PICTURE_FILE));
      if (bytes.length > PICTURE_MAX_BYTES) return undefined;
      if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return undefined;
      return `data:image/png;base64,${bytes.toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  /** The installed browsers that have a profile list, with fresh tokens. */
  async list(): Promise<BrowserChoice[]> {
    this.launches = new Map();
    const { localAppData } = this.deps.env;
    if (!localAppData) return [];
    const browsers: BrowserChoice[] = [];
    for (const kind of BROWSERS) {
      const userData = join(localAppData, ...kind.userData);
      let source: string;
      try {
        source = await readFile(join(userData, 'Local State'), 'utf8');
      } catch {
        continue;
      }
      const profiles = parseLocalState(source);
      if (profiles.length === 0) continue;
      const exe = await this.findExe(kind);
      if (!exe) continue;
      const token = (launch: Launch) => {
        const id = randomUUID();
        this.launches.set(id, launch);
        return id;
      };
      browsers.push({
        id: kind.id,
        name: kind.name,
        profiles: await Promise.all(
          profiles.map(async (profile) => {
            const picture = await this.picture(userData, profile.dir);
            return {
              token: token({ kind, exe, target: { dir: profile.dir, name: profile.name } }),
              name: profile.name,
              color: profile.color,
              ...(picture ? { picture } : {}),
            };
          }),
        ),
        private: { token: token({ kind, exe, target: 'private' }), label: kind.privateLabel },
      });
    }
    return browsers;
  }

  /** Opens `raw` with a token from the last listing. */
  open(token: string, raw: string): BridgeResult<null> {
    const url = parseWebUrl(raw);
    if (!url) return fail('invalid-request', 'Only web addresses can be opened.');
    const launch = this.launches.get(token);
    if (!launch) return fail('not-found', 'That browser profile is no longer listed.');
    if (this.deps.record) {
      this.deps.record.push({
        browser: launch.kind.id,
        profile: launch.target === 'private' ? 'private' : launch.target.name,
        url: url.href,
      });
      return { ok: true, value: null };
    }
    const child = spawn(launch.exe, launchArgs(launch.kind, launch.target, url.href), {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', (error) => console.error('[main] could not start the browser', error));
    child.unref();
    return { ok: true, value: null };
  }
}

function fail(code: string, message: string): BridgeResult<never> {
  return { ok: false, error: { code, message } };
}
