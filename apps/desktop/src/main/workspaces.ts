// Workspaces known on this device (ARCHITECTURE.md §11.4): the ones opened here, most recent
// first, kept in settings.json with their IDs, and the tokens that name a workspace folder to
// the renderer, which never sees paths. The default workspace (`<profile>/workspace`) is always
// offered, so a person can go back to it.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { WorkspaceList } from '../shared/bridge';
import { readSettings, updateSettings, workspaceDir } from './paths';

/** How many workspaces the menu remembers. */
const RECENT_LIMIT = 10;
const DEFAULT_NAME = 'MyNote';

const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** The default workspace folder. */
export function defaultWorkspaceDir(): string {
  return workspaceDir({});
}

/** Records that the workspace in `dir` was opened, with its ID. */
export function rememberWorkspace(dir: string, workspaceId: string): void {
  const recent = (readSettings().recentWorkspaces ?? []).filter((w) => !same(w.dir, dir));
  updateSettings({
    recentWorkspaces: [{ dir, workspaceId }, ...recent].slice(0, RECENT_LIMIT),
  });
}

/** Workspace IDs known on this device, besides the open one's. */
export function knownWorkspaceIds(): string[] {
  return (readSettings().recentWorkspaces ?? []).map((w) => w.workspaceId);
}

/** Folders named by tokens, waiting for `workspace.switch`. */
const offered = new Map<string, string>();

/** A one-time token for a workspace folder. */
export function offerWorkspace(dir: string): string {
  const token = randomUUID();
  offered.set(token, dir);
  return token;
}

/** The folder a token names, once. */
export function takeWorkspace(token: string): string | null {
  const dir = offered.get(token) ?? null;
  offered.delete(token);
  return dir;
}

/** Name of the key file an encrypted workspace keeps beside its database (`@mynote/store`). */
const KEYS_FILE = 'mynote.keys.json';

function describe(dir: string) {
  const isDefault = same(dir, defaultWorkspaceDir());
  return {
    name: isDefault ? DEFAULT_NAME : basename(dir),
    isDefault,
    locked: existsSync(join(dir, KEYS_FILE)),
  };
}

/** The name the workspace menu and the password screen show for a folder. */
export function workspaceName(dir: string): string {
  return describe(dir).name;
}

/** The open workspace and the others: the default one, then recent ones that still exist. */
export function listWorkspaces(currentDir: string): WorkspaceList {
  const candidates = [
    defaultWorkspaceDir(),
    ...(readSettings().recentWorkspaces ?? [])
      .map((w) => w.dir)
      .filter((dir) => existsSync(join(dir, 'mynote.sqlite'))),
  ];
  const others: WorkspaceList['others'] = [];
  const seen: string[] = [currentDir];
  for (const dir of candidates) {
    if (seen.some((s) => same(s, dir))) continue;
    seen.push(dir);
    others.push({ ...describe(dir), token: offerWorkspace(dir) });
  }
  return { current: describe(currentDir), others };
}
