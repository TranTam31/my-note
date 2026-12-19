import { formatBlockLink } from '@mynote/model';
import { clipboard, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import {
  BRIDGE_CHANNEL,
  MAIN_OPERATIONS,
  type BridgeResult,
  type MainOperationName,
  type OperationName,
  type Payload,
  type WorkerOperationName,
} from '../shared/bridge';
import { exportArchive, openArchive } from './archive';
import type { BrowserProfiles } from './browser-profiles';
import { createBackup, restoreBackup, restoreEncryptedBackup } from './backup';
import type { LockController } from './lock';
import { validateRequest } from './bridge-validation';
import {
  chooseCsv,
  chooseMarkdown,
  chooseNotionExport,
  chooseNotionRepair,
  importCsv,
} from './imports';
import type { ClipboardSampleStore } from './clipboard-samples';
import type { DeepLinkRouter } from './deep-links';
import {
  chooseAsset,
  copyAssetImage,
  copyImageBlock,
  openPlayer,
  openWebLink,
  readClipboardBlocks,
  saveAssetCopy,
  showAssetInFolder,
} from './media';
import { fetchPreview, PreviewError, type PreviewDeps } from './previews';
import type { RecoveryStore } from './recovery';
import type { Shortcuts } from './shortcuts';
import type { Spellcheck } from './spellcheck';
import { TranslationError, type Translator } from './translate';
import { applyTheme } from './theme';
import type { UiStateStore } from './ui-state';
import type { NativeMenus } from './native-menu';
import type { UrlPolicy } from './url-policy';
import type { WebTabs } from './web-tabs';
import type { WorkerHost } from './worker-host';
import { listWorkspaces, takeWorkspace } from './workspaces';

/** Worker operations that may take longer than the usual 30 s (a whole journal's conversion). */
const SLOW_OPERATIONS: Partial<Record<string, number>> = {
  'journal.convertPreview': 2 * 60 * 1000,
  'journal.convert': 10 * 60 * 1000,
};

export interface BridgeOptions {
  host: WorkerHost;
  policy: UrlPolicy;
  recovery: RecoveryStore;
  uiState: UiStateStore;
  deepLinks: DeepLinkRouter;
  /** The open workspace's ID (block links name it). */
  workspaceId(): Promise<string | null>;
  /** Development builds only: where captured clipboard samples go; null refuses them. */
  clipboardSamples: ClipboardSampleStore | null;
  /** Development and test builds only: refuse every save, to exercise the failure path. */
  failSaves?: boolean;
  /** The window dialogs belong to. */
  window(): BrowserWindow | null;
  /** Saves the window's pending edits (before an export). */
  flush(): Promise<void>;
  /** Closes the open workspace and opens the one in `dir`; the window reloads. */
  switchWorkspace(dir: string): Promise<BridgeResult<null>>;
  /** Network rules for link previews; tests swap the web for a local stand-in. */
  previews: Omit<PreviewDeps, 'storeImage'>;
  /** Test builds (hidden windows): player windows make no requests, and web links are recorded
   * instead of opened in the browser. */
  offlinePlayer: boolean;
  /** The password lock (§4.3). */
  lock: LockController;
  /** Browser profiles for Open link as (PLAN.md P12.1). */
  browsers: BrowserProfiles;
  /** Web tabs (PLAN.md P12.2). */
  webTabs: WebTabs;
  /** Native menus, drawn above web tabs. */
  menus: NativeMenus;
  /** Spellcheck (PLAN.md P13.6). */
  spellcheck: Spellcheck;
  /** Translation of selected text (§14.6). */
  translator: Translator;
  /** Keyboard shortcuts changed on this device (§9.5). */
  shortcuts: Shortcuts;
}

const isMainOperation = (op: OperationName): op is MainOperationName =>
  (MAIN_OPERATIONS as readonly string[]).includes(op);

/** Routes bridge calls from the app's own top-level page, after validation (§4.1). */
/** Site icons for web mentions, fetched once per site while the app runs (PLAN.md P11.11). */
const iconCache = new Map<string, Uint8Array | null>();

export function registerBridge(options: BridgeOptions): void {
  ipcMain.handle(
    BRIDGE_CHANNEL,
    async (
      event: IpcMainInvokeEvent,
      op: unknown,
      payload: unknown,
    ): Promise<BridgeResult<unknown>> => {
      const frame = event.senderFrame;
      if (!frame || frame.parent || !options.policy.isAppUrl(frame.url)) {
        return {
          ok: false,
          error: { code: 'invalid-request', message: 'Request refused: unknown sender.' },
        };
      }
      const request = validateRequest(op, payload);
      if (!request.ok) return request;
      const { op: name, payload: valid } = request.value;
      if (isMainOperation(name)) return handleMain(options, name, valid);
      if (name === 'blocks.applyChanges' && options.failSaves) {
        return {
          ok: false,
          error: { code: 'test-failure', message: 'Saving is turned off for this test.' },
        };
      }
      return options.host.request(name as WorkerOperationName, valid, SLOW_OPERATIONS[name]);
    },
  );
}

async function handleMain(
  options: BridgeOptions,
  op: MainOperationName,
  payload: unknown,
): Promise<BridgeResult<unknown>> {
  try {
    switch (op) {
      case 'recovery.save':
        options.recovery.save(payload as Payload<'recovery.save'>);
        return { ok: true, value: null };
      case 'recovery.list':
        return { ok: true, value: options.recovery.list() };
      case 'recovery.discard':
        options.recovery.discard((payload as Payload<'recovery.discard'>).pageId);
        return { ok: true, value: null };
      case 'uiState.load':
        return {
          ok: true,
          value: options.uiState.load((payload as Payload<'uiState.load'>).workspaceId),
        };
      case 'uiState.save': {
        const { workspaceId, session } = payload as Payload<'uiState.save'>;
        options.uiState.save(workspaceId, session);
        return { ok: true, value: null };
      }
      case 'theme.get':
        return { ok: true, value: options.uiState.loadTheme() };
      case 'theme.set': {
        const { theme } = payload as Payload<'theme.set'>;
        options.uiState.saveTheme(theme);
        applyTheme(theme);
        return { ok: true, value: null };
      }
      case 'spellcheck.get':
        return { ok: true, value: await options.spellcheck.state() };
      case 'spellcheck.set':
        options.spellcheck.set(payload as Payload<'spellcheck.set'>);
        return { ok: true, value: await options.spellcheck.state() };
      case 'spellcheck.addWord':
        options.spellcheck.addWord((payload as Payload<'spellcheck.addWord'>).word);
        return { ok: true, value: null };
      case 'spellcheck.removeWord':
        options.spellcheck.removeWord((payload as Payload<'spellcheck.removeWord'>).word);
        return { ok: true, value: null };
      case 'spellcheck.replace':
        options
          .window()
          ?.webContents.replaceMisspelling((payload as Payload<'spellcheck.replace'>).word);
        return { ok: true, value: null };
      case 'translation.get':
        return { ok: true, value: options.translator.settings() };
      case 'translation.set':
        return { ok: true, value: options.translator.set(payload as Payload<'translation.set'>) };
      case 'shortcuts.get':
        return { ok: true, value: options.shortcuts.get() };
      case 'shortcuts.set':
        return {
          ok: true,
          value: options.shortcuts.set((payload as Payload<'shortcuts.set'>).overrides),
        };
      case 'translation.translate':
        try {
          const { text } = payload as Payload<'translation.translate'>;
          return { ok: true, value: await options.translator.translate(text) };
        } catch (error) {
          if (error instanceof TranslationError) {
            if (error.cause) console.error('[main] translation failed', error.cause);
            return { ok: false, error: { code: error.code, message: error.message } };
          }
          throw error;
        }
      case 'edit.run': {
        const contents = options.window()?.webContents;
        if (contents) {
          const command = (payload as Payload<'edit.run'>).command;
          contents[command]();
        }
        return { ok: true, value: null };
      }
      case 'findOptions.get':
        return { ok: true, value: options.uiState.loadFindOptions() };
      case 'findOptions.set':
        options.uiState.saveFindOptions((payload as Payload<'findOptions.set'>).options);
        return { ok: true, value: null };
      case 'editedPages.get':
        return { ok: true, value: options.uiState.loadEditedPages() };
      case 'editedPages.set':
        options.uiState.saveEditedPages((payload as Payload<'editedPages.set'>).on);
        return { ok: true, value: null };
      case 'pageZoom.get':
        return { ok: true, value: options.uiState.loadPageZoom() };
      case 'pageZoom.set':
        options.uiState.savePageZoom((payload as Payload<'pageZoom.set'>).zoom);
        return { ok: true, value: null };
      case 'clipboard.copyBlockLink': {
        const workspaceId = await options.workspaceId();
        if (!workspaceId) {
          return { ok: false, error: { code: 'not-found', message: 'No workspace is open.' } };
        }
        const link = formatBlockLink(
          workspaceId,
          (payload as Payload<'clipboard.copyBlockLink'>).blockId,
        );
        await clipboard.writeText(link);
        return { ok: true, value: { link } };
      }
      case 'clipboard.copyImageBlock':
        return await copyImageBlock(options.host, payload as Payload<'clipboard.copyImageBlock'>);
      case 'clipboard.readBlocks':
        return await readClipboardBlocks();
      case 'clipboard.writeText':
        await clipboard.writeText((payload as Payload<'clipboard.writeText'>).text);
        return { ok: true, value: null };
      case 'deepLinks.ready':
        options.deepLinks.markReady();
        return { ok: true, value: null };
      case 'assets.choose':
        return await chooseAsset(
          options.host,
          options.window(),
          (payload as Payload<'assets.choose'>).kind,
        );
      case 'import.notion':
        return await chooseNotionExport(options.host, options.window());
      case 'import.notionRepair':
        return await chooseNotionRepair(options.host, options.window());
      case 'import.markdown':
        return await chooseMarkdown(
          options.host,
          options.window(),
          (payload as Payload<'import.markdown'>).from,
        );
      case 'archive.export':
        return await exportArchive(options.host, options.window(), options.flush);
      case 'archive.open':
        return await openArchive(options.host, options.window());
      case 'backup.create':
        return await createBackup(options.host, options.window(), options.flush);
      case 'backup.restore':
        return await restoreBackup(options.host, options.window());
      case 'backup.restoreEncrypted':
        return await restoreEncryptedBackup(
          options.host,
          options.window(),
          payload as Payload<'backup.restoreEncrypted'>,
        );
      case 'lock.status':
        return await options.lock.status();
      case 'lock.unlock':
        return await options.lock.unlock(payload as Payload<'lock.unlock'>);
      case 'lock.lockNow':
        // Answered first: the reload that follows ends the renderer's wait anyway.
        setTimeout(() => void options.lock.lockNow(), 0);
        return { ok: true, value: null };
      case 'lock.newRecoveryKey':
        return await options.lock.newRecoveryKey();
      case 'lock.enable':
        return await options.lock.enable(payload as Payload<'lock.enable'>);
      case 'lock.disable':
        return await options.lock.disable(payload as Payload<'lock.disable'>);
      case 'lock.changePassword':
        return await options.lock.changePassword(payload as Payload<'lock.changePassword'>);
      case 'lock.checkPassword':
        return await options.lock.checkPassword(
          (payload as Payload<'lock.checkPassword'>).password,
        );
      case 'lock.setRecoveryKey':
        return await options.lock.setRecoveryKey(payload as Payload<'lock.setRecoveryKey'>);
      case 'lock.saveRecoveryKey':
        return await options.lock.saveRecoveryKey(
          (payload as Payload<'lock.saveRecoveryKey'>).recoveryKey,
        );
      case 'lock.settings':
        options.lock.updateSettings(payload as Payload<'lock.settings'>);
        return { ok: true, value: null };
      case 'workspace.list':
        return { ok: true, value: listWorkspaces(options.host.workspaceDir) };
      case 'workspace.switch': {
        const dir = takeWorkspace((payload as Payload<'workspace.switch'>).token);
        if (!dir) {
          return {
            ok: false,
            error: { code: 'invalid-request', message: 'That workspace is no longer waiting.' },
          };
        }
        return await options.switchWorkspace(dir);
      }
      case 'import.csvChoose':
        return await chooseCsv(options.host, options.window());
      case 'import.csv':
        return await importCsv(options.host, payload as Payload<'import.csv'>);
      case 'assets.saveCopy':
        return await saveAssetCopy(
          options.host,
          options.window(),
          payload as Payload<'assets.saveCopy'>,
        );
      case 'assets.showInFolder':
        return await showAssetInFolder(
          options.host,
          (payload as Payload<'assets.showInFolder'>).id,
        );
      case 'assets.copyImage':
        return await copyAssetImage(options.host, (payload as Payload<'assets.copyImage'>).id);
      case 'previews.fetch': {
        const { url, kind } = payload as Payload<'previews.fetch'>;
        try {
          const value = await fetchPreview(url, kind, {
            ...options.previews,
            iconCache,
            storeImage: async (bytes) => {
              const stored = await options.host.requestInternal('assets.store', {
                bytes,
                source: 'preview',
              });
              return stored.ok ? stored.value.id : undefined;
            },
          });
          return { ok: true, value };
        } catch (error) {
          if (error instanceof PreviewError) {
            return { ok: false, error: { code: error.code, message: error.message } };
          }
          throw error;
        }
      }
      case 'player.open':
        return openPlayer((payload as Payload<'player.open'>).url, {
          offline: options.offlinePlayer,
        });
      case 'links.open':
        return await openWebLink((payload as Payload<'links.open'>).url, {
          record: options.offlinePlayer,
        });
      case 'links.browsers':
        return { ok: true, value: await options.browsers.list() };
      case 'links.openIn': {
        const { token, url } = payload as Payload<'links.openIn'>;
        return options.browsers.open(token, url);
      }
      case 'web.show': {
        const { tabId, ...rest } = payload as Payload<'web.show'>;
        options.webTabs.show(tabId, rest);
        return { ok: true, value: null };
      }
      case 'web.navigate': {
        const { tabId, url } = payload as Payload<'web.navigate'>;
        options.webTabs.navigate(tabId, url);
        return { ok: true, value: null };
      }
      case 'web.command': {
        const { tabId, command } = payload as Payload<'web.command'>;
        options.webTabs.command(tabId, command);
        return { ok: true, value: null };
      }
      case 'web.find': {
        const { tabId, ...find } = payload as Payload<'web.find'>;
        options.webTabs.find(tabId, find);
        return { ok: true, value: null };
      }
      case 'web.stopFind': {
        const { tabId, keep } = payload as Payload<'web.stopFind'>;
        options.webTabs.stopFind(tabId, keep);
        return { ok: true, value: null };
      }
      case 'web.close':
        options.webTabs.close((payload as Payload<'web.close'>).tabId);
        return { ok: true, value: null };
      case 'web.snapshot':
        return {
          ok: true,
          value: await options.webTabs.snapshot((payload as Payload<'web.snapshot'>).tabId),
        };
      case 'web.clearData':
        await options.webTabs.clearData();
        return { ok: true, value: null };
      case 'menu.popup': {
        const { x, y, items } = payload as Payload<'menu.popup'>;
        return { ok: true, value: await options.menus.popup(x, y, items) };
      }
      case 'dev.saveClipboardSample': {
        if (!options.clipboardSamples) {
          return {
            ok: false,
            error: { code: 'invalid-request', message: 'Only development builds capture samples.' },
          };
        }
        const { sample } = payload as Payload<'dev.saveClipboardSample'>;
        return { ok: true, value: { path: options.clipboardSamples.save(sample) } };
      }
    }
  } catch (error) {
    console.error(`[main] ${op} failed`, error);
    return {
      ok: false,
      error: { code: 'internal', message: 'The operation failed; details are in the log.' },
    };
  }
}
