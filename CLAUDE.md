# MyNote — project guide

Offline, Windows-first desktop note app built from blocks. Design: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Order of work and progress: [PLAN.md](PLAN.md). Read the relevant sections before changing behavior, and update ARCHITECTURE.md (with its changelog) in the same change when a design decision moves.

## Layout

```
apps/desktop/        Electron app (electron-vite)
  src/main/          lifecycle, window, security, bridge routing, worker host
  src/preload/       contextBridge API (sandboxed, bundled to CommonJS)
  src/worker/        data worker: owns the SQLite connection
  src/shared/        types shared by renderer, preload, main and worker
  src/renderer/      React + BlockNote
packages/model/      block registry core (no React, no SQLite)
packages/store/      Drizzle schema, migrations, workspace open/lock (no React, no Electron)
packages/import/     importers (no React, no Electron)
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
| `pnpm test:e2e:packaged` | Packages, then checks the packaged runtime. Shows a window briefly. |
| `pnpm db:generate` | Generate a SQL migration from `packages/store/src/schema.ts`. |

A change is done when `pnpm check` and all three test layers pass. CI runs the same on `windows-latest`.

## Where data lives

- App profile: Electron's user data folder, `%APPDATA%\MyNote` (from `productName`; the same in development and packaged). `--user-data-dir=<absolute path>` overrides it.
- Workspace: `<profile>/workspace/` (`mynote.sqlite`, `mynote.lock`), or `workspaceDir` in `<profile>/settings.json`.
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
- **Hidden windows** (`MYNOTE_HIDDEN_WINDOW=1`) are ignored in packaged builds by design.
