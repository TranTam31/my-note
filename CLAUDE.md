# MyNote — project guide

Offline, Windows-first desktop note app built from blocks. Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Order of work and progress: [PLAN.md](PLAN.md). Manual release checks: [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md). Read the relevant sections before changing behavior, and update ARCHITECTURE.md (with its changelog) in the same change when a design decision moves.

## Layout

```
apps/desktop/        Electron app (electron-vite)
  src/main/          lifecycle, window, security, bridge routing, worker host
  src/preload/       contextBridge API (sandboxed, bundled to CommonJS)
  src/worker/        data worker: owns the SQLite connection
  src/shared/        types shared by renderer, preload, main and worker
  src/renderer/      React + BlockNote: styles/, ui/, services/, shell/, page/, dialogs/,
                     editor/, blocks/ (one-way imports, docs/UI-REDESIGN.md §2.3)
packages/model/      block registry core, database schema and query (no React, no SQLite)
packages/store/      Drizzle schema, migrations, workspace open/lock (no React, no Electron)
packages/import/     importers: Notion clipboard parser, sample sanitizer; `files`: ZIP, HTML, Notion export, Markdown, CSV (Node, worker only)
tests/unit|integration|e2e
scripts/             repository tooling (license check)
```

Package boundaries are enforced by ESLint (`eslint.config.js`), not by convention.

## Commands

Node 24 (`.nvmrc`; 22.16+ works) and pnpm (version pinned in `package.json`).

| Command | What it does |
|---|---|
| `pnpm install` | Install. Electron downloads its binary the first time it is started (or `pnpm --filter @mynote/desktop exec electron --version`). |
| `pnpm dev` | Desktop app with hot reload. |
| `pnpm dev:web` | Renderer only in a browser at http://localhost:5174 (no data worker). |
| `pnpm build` | Build main, preload, worker and renderer into `apps/desktop/out`. |
| `pnpm package:win` | Windows installer in `apps/desktop/release`. `pnpm --filter @mynote/desktop package:dir` builds the unpacked folder only. |
| `pnpm check` | Lint, Prettier check, license check, typecheck. |
| `pnpm test:unit` / `pnpm test:integration` | Vitest projects. Integration tests use temporary folders. |
| `pnpm test:e2e` | Builds, then Playwright drives the built app with hidden windows. |
| `pnpm test:e2e:packaged` | Packages, then checks the packaged runtime, its license notices and reopening it. Shows a window briefly. |
| `pnpm db:generate` | Generate a SQL migration from `packages/store/src/schema.ts`. Hand-written SQL (FTS5, triggers): `pnpm --filter @mynote/store exec drizzle-kit generate --custom --name <name>`. |
| `pnpm bench` | Store benchmarks (Drizzle vs raw SQL, plain and encrypted); writes `.tmp/bench-store.md`. Not in CI. |
| `pnpm bench:e2e` | Builds, then measures in the app: typing on a 10,000-block page (`.tmp/bench-typing.md`), cold start, opening a 2,000-block page and memory (`.tmp/bench-open.md`). Not in CI. |

A change is done when `pnpm check` and all three test layers pass. CI runs the same on `windows-latest`.

## Where data lives

- App profile: Electron's user data folder, `%APPDATA%\MyNote` (from `productName`; the same in development and packaged). `--user-data-dir=<absolute path>` overrides it.
- Workspace: `<profile>/workspace/` (`mynote.sqlite`, `mynote.lock`), or `workspaceDir` in `<profile>/settings.json`. A new workspace has a root block and one starter page. `recentWorkspaces` in the same file (folder and ID) feeds the workspace menu. With the password lock on, `mynote.keys.json` sits beside the database (wrapped data key, never the password), and `lockIdleMinutes` / `lockOnSleep` in `settings.json` are this device's locking choices.
- Backups: a folder `MyNote backup YYYY-MM-DD HH-mm` with `mynote.sqlite`, `assets/` and `backup.json` (written last), wherever the person chose.
- Assets (stored images and files): `<workspace>/assets/<first two hash chars>/<sha256>`; writes go through `<workspace>/assets/.staging`, emptied at open.
- Recovery files (a page's document after a save failed for good): `<profile>/recovery/<pageId>.json`, written by the main process.
- Tabs, views and the theme setting (UI state for this device): `<profile>/ui-state.json`, one tab session per workspace ID plus `theme`, written by the main process. Sidebar expansion is in the renderer's localStorage.
- Tests: integration tests use `os.tmpdir()/mynote-test-*`; E2E tests launch with a temporary `--user-data-dir` (`mynote-e2e-*`) and delete it afterwards. `.tmp/` in the repository is ignored and free for scratch workspaces.

## Rules

- Release quality on `main`: tests for every behavior, migrations that keep data, no throwaway code.
- Security boundaries are never relaxed: `contextIsolation`, `sandbox`, no `nodeIntegration`, the preload exposes named operations only, the main process validates every payload with zod (`src/main/bridge-validation.ts`), no remote requests (`src/main/url-policy.ts`).
- Dependencies are pinned to exact versions and must pass `pnpm check:licenses` (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and similar; no GPL/AGPL). Never add `@blocknote/xl-*`.
- Docs and code in English. No personal data, local paths or secrets in the repository.
- Commit messages: `<type>(<scope>): <description>` subject, bullet-point body, in English.

## Known traps

- **SQLite driver.** The app uses `better-sqlite3-multiple-ciphers` (encryption, §4.3). Drizzle's driver imports `better-sqlite3`, so that name is aliased to the fork: through pnpm (`"better-sqlite3": "npm:better-sqlite3-multiple-ciphers@…"`) for Node and tests, and through `resolve.alias` in `electron.vite.config.ts` for the app bundle. Keep both versions identical.
- **No native rebuild.** The fork ships Node-API prebuilds, so one binary loads in Node and in Electron. `npmRebuild: false` in `electron-builder.yml`; its install script is disabled in `pnpm-workspace.yaml` (`allowBuilds`).
- **pnpm 11 build approvals** live under `allowBuilds` in `pnpm-workspace.yaml`. A new package with an install script fails `pnpm install` until it is listed there (true or false).
- **Encryption findings (P1.6).** `rekey` works in WAL mode. The online backup API (`db.backup`) refuses an encrypted source, so backups of encrypted workspaces must use `VACUUM INTO`, which writes a copy encrypted with the same key.
- **Fonts.** BlockNote's bundled Inter covers Latin only; the app uses system fonts (Segoe UI), which cover Vietnamese.
- **Types.** BlockNote's types do not compile with `exactOptionalPropertyTypes`, so it is off in `apps/desktop/tsconfig.web.json` only. typescript-eslint supports TypeScript < 6.1, so TypeScript stays on 6.0.
- **Migrations path.** In development the main process finds migrations relative to its built file (`out/main`), not `app.getAppPath()`, which changes with how Electron is launched. Packaged builds read them from `resources/migrations`.
- **Hidden windows** (`MYNOTE_HIDDEN_WINDOW=1`) are ignored in packaged builds by design. So are `MYNOTE_E2E_FAIL_SAVES=1`, which makes every save fail to exercise retries and recovery files, and `MYNOTE_E2E_FAKE_WEB=http://127.0.0.1:<port>`, which sends link previews to a local server (the original URL arrives URL-encoded in the path).
- **Where block code lives.** Block types, codecs, ordering and the batch builder are in `packages/model` (pure; unit-tested). The store validates every write with the same registry. The renderer's change tracker and save queue (`src/renderer/editor/saving/`) take plain functions instead of BlockNote, so they are unit-tested too.
- **Closing waits for saves.** The main process asks the renderer to flush (`FLUSH_CHANNEL`) on window close and on `before-quit` (Playwright's `close()` calls `app.quit()`), and only then shuts the worker down.
- **BlockNote facts.** Toggle open/closed state lives in localStorage (`toggle-<id>`), not in the block; the renderer syncs it with the stored `open` prop. Tables carry no IDs; the codec keeps them by position. Edits less than 500 ms apart merge into one undo step (tests wait between steps). Shift+Tab on a top-level block moves focus out of the editor. The DOM nests a toggle's content inside a frame (`.bn-toggle-slot`), so tests find a block's text with a descendant selector. Inline code excludes every other mark, links included; text carrying both throws while the document is built, so `decodeInline` drops the extra styles (stored text from Notion or Markdown may have them). `EditorBoundary` turns any such failure into a notice on that page instead of a blank window.
- **Store writes** go through `applyChanges` (editor batches) or the page operations in `packages/store/src/pages.ts` (create, rename, move, duplicate, trash, restore, purge, Turn into → Page): each is one immediate transaction validated with the registry; editor batches stay inside the editor root. Tests in `tests/integration` open workspaces with `openTestWorkspace()`, which runs `checkWorkspace()` when the test ends.
- **Bridge calls.** The preload exposes `call(op, payload)` with an allow-list (`OPERATION_NAMES` in `src/shared/bridge.ts`, kept complete by a type check). A new operation needs its types in `Operations`, its name in `OPERATION_NAMES`, a payload schema in `bridge-validation.ts`, and a worker handler or a case in `MAIN_OPERATIONS` / `ipc.ts`. The renderer calls `call()` (throws `BridgeFailure`) or `request()` (returns the result) from `src/renderer/services/bridge.ts`.
- **Operations outside an editor** (sidebar, trash, page header) save the open editors first, then patch them with the worker's `TreeChange` (`src/renderer/services/page-actions.ts`, `src/renderer/editor/saving/patches.ts`), then call `bumpRevision()` so the sidebar, labels and backlinks reload. Patches run inside `tracker.withoutTracking` and an `addToHistory: false` transaction.
- **No application menu.** `Menu.setApplicationMenu(null)` frees Ctrl+W, Ctrl+Tab and friends for the tab strip. In development F12 or Ctrl+Shift+I still opens the developer tools.
- **Electron 45 clipboard** is asynchronous (`await clipboard.writeText()`), and reading it from an unfocused (hidden test) window returns an empty string. Tests write the clipboard from the main process and check results by pasting, never by reading it back.
- **Deep links in tests.** A second process (`spawn(electron, [mainEntry, --user-data-dir=…, link])`) with the same profile hands its arguments to the first instance and exits; `launchApp({ args })` passes a link at launch. Development runs never register the protocol (the installer does).
- **Block selection** (`src/renderer/editor/selection/selection-controller.ts`) lives outside ProseMirror. In block mode the editor's container has the focus, so keys and clipboard events go there, not to BlockNote. Tests read it from `data-block-selection` on `[data-role="main"]`. Menus passed to BlockNote (`sideMenu`, `tableHandle`, `dragHandleMenu`) must be stable components (`useMemo`): an inline function remounts an open menu on every re-render, and the click is lost.
- **ProseMirror packages.** `prosemirror-state` and `prosemirror-model` are pinned to the exact versions BlockNote resolves to, so there is one copy of each. Upgrade them together with BlockNote. Inside `editor.transact(...)`, never read `editor.prosemirrorState` or call `exec`/`canExec` (BlockNote throws); nested `transact` calls share one transaction, so they are one undo step.
- **Clipboard in E2E.** Ctrl+C and Ctrl+V work in hidden windows, and MyNote's custom format survives the round trip. Notion's formats cannot be put on the system clipboard from outside, so tests dispatch a synthetic `paste` event carrying a `DataTransfer`. The clipboard persists between tests: always copy before pasting.
- **Seeding pages in tests.** Sort keys must be valid fractional keys (`keysBetween`, or literals such as `a0`, `a1`); `b0` is not one, and saves of that page fail in the renderer.
- **Databases.** Schema, values, the view query and the schema-editing helpers are pure functions in `packages/model/src/database/` (unit-tested). Store operations are in `packages/store/src/databases.ts`, and the tree helpers they share with pages in `packages/store/src/tree.ts`. A database block is placement only, like a page block: it is copied, cut and duplicated by ID in the worker. Records are pages under it with `props.values`; they never load into the hosting editor. Schema changes never rewrite record values, which are read under the current type.
- **Input islands.** A database view lives inside the editor. Its block is `meta.selectable: false`, so ProseMirror ignores events inside it, and it carries `data-mynote-island`. Any new container-level listener in the editor must skip events where `inIsland(event.target)` (`src/renderer/ui/islands.ts`), or typing in a cell reaches block selection.
- **Clipboard tests all failing at once.** If every copy/paste E2E test gets an empty paste, check the Windows clipboard itself (`Get-Clipboard` in PowerShell). When the system clipboard is unusable, those tests fail through no fault of the code.
- **File importers use Node.** `@mynote/import/files` (ZIP reader, HTML parser, and the Notion export, Markdown and CSV importers built on them) uses `zlib` and `fs`, so it runs in the data worker; the renderer may import only `@mynote/import` (lint rule). Tests build ZIPs, hostile ones included, with `tests/helpers/zip-writer.ts`; real (sanitized) Notion exports are in `tests/fixtures/notion-export/`. An import is planned there and written by the store's `writeImport` in one transaction. Worker handlers may return a promise (imports read files in pieces); the main process passes a longer timeout to `requestInternal` for them. Folder sources (`openFolderSource`, `openFilesSource`) must check real paths on every read: `lstat` alone misses a junction in the middle of a path. A CSV import is two calls: the main process keeps the chosen path and the renderer names it by a token.
- **Archives and switching workspaces.** `collectWorkspaceRows` and `restoreWorkspace` (store) and `writeArchive`/`openArchive` (`@mynote/import/files`) make and read MyNote archives; the worker joins them. A restore never trusts rows: unknown types, invalid props or content, bad sort keys and anything the workspace check reports refuse it and leave the folder as found. `WorkerHost.restart()` switches workspaces; the main process then writes `settings.json` (`updateSettings`) and reloads the window. Tests that need two open dialogs in a row pass `openSequence` to `mockDialogs`. Backups (`writeBackup`/`restoreBackup`, `packages/store/src/backup.ts`) copy the database with `VACUUM INTO` and switch the copy to `journal_mode = DELETE`; a restore opens the copy with `openWorkspace`, which migrates it. A restored copy whose workspace ID is known on this device (open, or in `recentWorkspaces`) gets a new ID. The renderer names workspaces by one-time tokens (`src/main/workspaces.ts`), never by path.
- **Password lock.** Keys and encrypted asset files are in `packages/store/src/keys.ts`; turning on and off in `password-lock.ts`. An encrypted workspace's asset files are named by a keyed hash, so always pass the workspace's keys to `assetFilePath` and read files with `readAssetBytes` (it decrypts and checks the hash), never `readFile` on a path. The worker starts locked and answers only `lock.status`, `lock.unlock`, `lock.lock` and `lock.newRecoveryKey` until unlocked; everything else returns `locked`. Locking reloads the window, so renderer state never outlives it. scrypt at N = 2^17 takes a few hundred milliseconds: store tests pass `{ scrypt: { N: 2 ** 10, r: 8, p: 1 } }`. `MYNOTE_E2E_IDLE_LOCK_MS` (ignored when packaged) locks after that many milliseconds without keyboard input in the window.
- **Timing in hidden windows.** An off-screen test window gets no steady vsync from Windows, so now and then its frames wait up to half a second with the page idle (keys "took" 500 ms, with no long task). `perf.spec.ts` launches with `--disable-gpu-vsync --disable-frame-rate-limit`; other tests must not assert on frame timing. Chromium reads `--disable-features` and similar switches before the main script runs, so `app.commandLine.appendSwitch` is too late for them: pass them on the command line.
- **License notices.** `apps/desktop/third-party-notices.ts` is a Vite plugin on every electron-vite target: it lists the npm packages in each bundle (`out/<target>/third-party.json`) and merges them with the native driver into `out/THIRD-PARTY-NOTICES.txt`, which electron-builder copies next to `MyNote.exe`. A new runtime (unbundled) dependency must be added to its `RUNTIME` list.
- **Notion samples.** `tests/fixtures/notion/` holds hand-written samples. In a development build, `/capture` in the slash menu saves the next paste, sanitized, to `<profile>/clipboard-samples/`.
- **Asset protocol.** `mynote-asset://asset/<id>` is registered as a privileged scheme before the app is ready (`registerAssetScheme()` at the top of `src/main/index.ts`) and handled on the default session only. A new place that shows assets needs nothing else, but the scheme must stay allowed in both `url-policy.ts` and the page CSP's `img-src`. The worker writes the files (`packages/store/src/assets.ts`); the main process only reads them.
- **Main-only worker operations** (`InternalOperations` in `src/shared/bridge.ts`, called with `host.requestInternal`) take paths or answer with them. Never add them to `OPERATION_NAMES` or give them a payload schema: that is what keeps the renderer from reaching them.
- **Preview fetcher** (`src/main/previews.ts`) is plain Node, tested in `tests/integration/previews` with a local server and fake DNS answers. Node's `BlockList` checks an IPv4 address against IPv6 rules too, so the IPv4 and IPv6 reserved lists must stay separate (one shared list refused every IPv4 address).
- **Player windows** run in their own in-memory session, so `security.ts` skips them; their rules are in `openPlayer` (`src/main/media.ts`). From hidden test windows they refuse every request; `__mynote.openedPlayers` records them for tests.
- **Media blocks** are selectable, so ProseMirror handles keys inside them: no inputs in a media block. The image caption is edited in a `Popover` portaled to `document.body`. Media blocks have no `.bn-inline-content`, so test helpers that click "the last block" must pick the last block that holds text.
- **Search** (`packages/store/src/search.ts`, rules in `packages/model/src/search.ts`). Two FTS5 indexes over `search_text`: `blocks_fts` (accents removed) and `blocks_fts_exact` (accents kept), both with prefix indexes for 1–6 characters. A query whose words all carry accents uses the exact one. Matches are read newest first without `ORDER BY rank` (bm25 over every match of a common word blew the 50 ms budget). A new trigger or rebuild must cover both tables, and `checkWorkspace` runs the integrity check on both. `pnpm bench` measures search over 100,000 blocks.
- **Partial indexes need their condition written out.** SQLite uses a partial index only when the query repeats its `WHERE` term. `type IN (?)` with a bound value scans the whole table, so the title query in `search.ts` also states `type IN ('page', 'database')`, exactly as `blocks_containers` does.
- **Never change attributes or classes on BlockNote's block DOM.** ProseMirror redraws a node whose DOM attributes change, so the change disappears within a frame. Draw per-block styling with a `<style>` rule keyed by `data-id`, as block selection and the reveal highlight do. Tests read `data-revealed` on the editor container (`[data-role]`).
- **Theme in E2E.** Playwright pins `prefers-color-scheme` to light in every window it launches, which hides `nativeTheme.themeSource`. A test about the theme launches with `launchApp({ realColorScheme: true })`. Colours come from `styles/tokens.css`; BlockNote's colour variables are mapped to them in `styles/base.css`.
- **Dialogs and icons.** Every modal uses `ui/dialog/Dialog.tsx`, which handles Escape, the scrim click, the focus trap and focus return. A handler inside that uses Escape for itself (reverting a draft) must call `preventDefault()`, or the dialog closes too. Icons come from `ui/icon/icons.tsx`, generated from the prototype's `<symbol>` elements; use `Icon`, `IconButton` (label required) or `Button` rather than emoji or characters.
- **Where shell hooks live.** `history-back`, `history-forward`, `breadcrumb`, `save-status`, `backlink-count` and `page-menu` are in the main view's bar (`view-bar`), outside `main-view`; `worker-status` is a visually hidden live region. The gone-page view (`page-gone`) is inside `main-view`. A closed sidebar is `inert` (`data-state="closed"` on `sidebar`): a test that clicks in it opens it first (`sidebar-open` or Ctrl+\).
