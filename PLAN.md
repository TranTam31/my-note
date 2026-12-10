# MyNote — Plan

The order of work, what "done" means for each phase, and progress. The design itself (what to build and why) is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); section numbers below (§) refer to that document.

## How to use this file

- **Quality bar.** MyNote is meant to be published as open source, so every task is held to release quality (§1 goal 8): tests that pass, migrations that keep data, security boundaries kept, license-compatible dependencies. No throwaway code on the main branch.
- Phases run in order: P1 → P11. P11 (Notion parity) comes before everything after it: MyNote must hold the user's Notion workspace as well as Notion does before new features start. P12–P16 come after the first release; P15 and P16 start with research, and their tasks are written once the research is done.
- A phase starts when the previous one is done, unless a task says otherwise.
- Each task is a checkbox. Tick it only when its code is merged and its tests pass.
- A phase is **done** when every task is ticked, every check under **Done when** passes, and its **Evidence** is filled in.
- **Evidence** is a short dated note: commands run and their results, test counts, measured timings (with hardware), anything left open and why. No claim without a check that ran.
- When a task changes a design decision, update ARCHITECTURE.md (and its changelog) in the same change.
- Near phases (P1, P2) are broken into small tasks. Later phases are listed at a coarser level and get split further when they come close.

## Overview

| Phase | Name | Main result | Status |
|---|---|---|---|
| P1 | Bootstrap | Empty desktop app with editor, data worker, Drizzle and test harness | In progress: all tasks done locally; CI not yet run |
| P2 | Block store core | One page edited and saved per block in the `blocks` table | In progress: all tasks done locally; CI not yet run (P1.11) |
| P3 | Pages and links | Nested pages, sidebar, trash, side peek, tabs, mentions, backlinks, deep links | In progress: all tasks done locally; CI not yet run (P1.11) |
| P4 | Editing parity | Notion-like selection, menus, keyboard rules, simple tables, Notion paste | In progress: P4.1–P4.6 done locally; P4.7 needs real Notion samples; manual A14 and A17 open; CI not yet run |
| P5 | Databases | Database block, Table and List views, records as pages | In progress: all tasks done locally; CI not yet run |
| P6 | Media | Local images and files, link previews, bookmarks, embeds | In progress: all tasks done locally; previews against the real web and Play in a visible window are manual checks; CI not yet run |
| P7 | Search | Full-text search with Vietnamese rules | In progress: all tasks done locally; CI not yet run |
| P8 | Import, export, backup | Notion/Markdown/CSV import, native archive, backup and restore | In progress: P8.1–P8.5 done locally |
| P9 | Password lock | Optional encryption on disk, password screen, change password, recovery key, automatic lock | In progress: P9.1–P9.4 done locally; CI not yet run |
| P10 | Release validation | All acceptance scenarios, manual Windows checks, budgets, installer | In progress: P10.3 and P10.5 done; automated parts of P10.1, P10.2 and P10.4 done; the manual checklist, the 2,000-block first paint, a clipboard-blocked E2E rerun and P10.6 (low disk space) open |
| P11 | Notion parity | Every block the user's Notion workspace uses shows and edits in MyNote, column layouts included, and blocks selected with the mouse as in Notion | In progress: P11.1–P11.11 done, P11.13 for the types it can convert |
| P12 | Links and web tabs | A menu on every link (copy, open in a Chrome profile), and private web tabs with a start page of saved sites | In progress: P12.1–P12.3 done locally; CI not yet run |
| P13 | Desktop app basics | Tabs in the title bar, instant tab switching, zoom and pinch zoom of the page area, find in page, spellcheck | In progress: P13.1–P13.5b done locally; CI not yet run |
| P14 | Journal | Days with real dates, topics, timeline and topic views, Notion journal conversion | Not started |
| P15 | AI access (research first) | Read tools, read-only MCP server, then in-app chat | Not started |
| P16 | User-defined blocks (research first) | Declarative block definitions and sandboxed widgets | Not started |

The UI redesign (matching `design/ui-prototype.html`) has its own staged plan in [docs/UI-REDESIGN.md](docs/UI-REDESIGN.md). Status: all ten stages (0–9) done locally; CI not yet run.

## Decisions to settle before a phase starts

| Question (§15) | Settle before |
|---|---|
| Encrypting SQLite driver in Electron; Drizzle and drizzle-kit versions; migrator at app start | During P1 (task P1.6) |
| Purge window for soft-deleted ordinary blocks: settled in P3 at 30 days (§6.6) | Done |
| Simple table storage: settled in P4, whole grid in one block with IDs matched by content (§7.2, §15.1) | Done |
| Per-block `created_time` from Notion: settled in P8, not available from the export or the connector's page reads; pages and records keep theirs (§6.8, §15.5) | Done |
| Web version: whether and how (§15.6) | After the first release |
| License for MyNote itself (§15.10) | Before the repository is made public |
| AI model for in-app chat; whether semantic search is needed (§15.7, §15.8) | P15 |
| Trust model for user-defined blocks (§15.9) | P16 |

---

## P1 — Bootstrap

Goal: a desktop app that opens an editor offline, with the data worker, Drizzle migrations and every test layer wired up, so P2 can focus on the data model.

### Tasks

- [x] **P1.1 Workspace setup.** pnpm workspace with `apps/desktop`, `packages/model`, `packages/store`, `packages/import`. Pin Node 24 LTS for tooling (`engines` and `.nvmrc`; the app itself runs on Electron's bundled Node) and pnpm through `packageManager`. Strict TypeScript project references. Prettier. Lint rules that enforce the package boundaries (§4.2): `model` has no React or SQLite, `store` has no React or Electron, the renderer imports only types from `store`. A license check that fails on dependencies outside the allowed list (§1 goal 8). `.gitignore` for build output, test results and workspaces created by tests.
- [x] **P1.2 Electron shell.** electron-vite app on the current stable Electron (exact version). One window with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, no webview. Block external navigation, new windows, permissions and every remote request (allow the dev server origin only in unpackaged runs). Single-instance lock.
- [x] **P1.3 Test-friendly windows.** When `MYNOTE_HIDDEN_WINDOW=1` (ignored in packaged builds), windows open off-screen, transparent, outside the taskbar and without taking focus, with background throttling off so the page still counts as visible.
- [x] **P1.4 Editor.** BlockNote core, react and mantine at one exact version (no `xl-*` packages). Render an editor with the default schema. Bundle fonts and UI assets; nothing is fetched at startup.
- [x] **P1.5 Preload bridge and data worker.** `worker_threads` worker started by the main process. Typed request/response channel (request ID, operation name, payload, result or typed error). Preload exposes named operations only; the main process validates each payload with zod before forwarding. A `ping` operation proves the round trip.
- [x] **P1.6 Database driver and Drizzle spike (gate).** Install `better-sqlite3-multiple-ciphers`, `drizzle-orm` and `drizzle-kit` at exact versions (§5.1, §4.3). Confirm in the packaged Electron runtime:
  - the driver loads (Node-API prebuild or electron-builder rebuild) and Drizzle's `better-sqlite3` driver opens a database through it;
  - FTS5 is available; WAL, `VACUUM INTO` and the online backup work on an encrypted database;
  - `key`/`rekey` encrypt a plain database, change the key and decrypt it again;
  - `rekey` on a database in WAL mode: if it is refused, record that turning the lock on or off switches to `journal_mode = DELETE`, rekeys, then switches back to WAL, and test that sequence;
  - `schema.ts` with the `meta` table generates a SQL migration;
  - the migrator applies migrations at worker start;
  - a hand-written custom migration containing a multi-statement trigger is applied intact.
  Record versions and results in Evidence. If the encrypting driver fails, stop and revisit §4.3 with the user before P2; do not fall back to a lock screen without encryption.
- [x] **P1.7 Workspace folder.** Default workspace under the app's user data folder (`workspace/`), overridable in `settings.json`. A lock file prevents a second process from writing it; read-only connections from other processes are allowed (§4.1). SQLite pragmas: WAL, `synchronous = FULL`, foreign keys on, busy timeout. Opening takes an optional key, so P9 adds the lock without changing how the store opens a workspace.
- [x] **P1.8 Scripts.** `dev`, `dev:web` (renderer only), `typecheck`, `test:unit`, `test:integration`, `test:e2e`, `build`, `package:win`.
- [x] **P1.9 Test harness.** Vitest projects `unit` and `integration` (integration tests use temp folders). Playwright launching the built app with a temporary `--user-data-dir`, hidden windows on by default, a helper to mock native dialogs. One smoke test: the window opens, the editor accepts text, the worker answers `ping`.
- [x] **P1.10 Project guide.** `CLAUDE.md` with how to run, build and test, where test and dev workspaces live, commit rules, and known traps as they are found.
- [ ] **P1.11 Continuous integration.** GitHub Actions on `windows-latest` for every push and pull request: install with the pinned pnpm and Node, then lint (including package boundaries), license check, typecheck, unit, integration, build and the E2E smoke test with hidden windows. Cache the pnpm store; upload Playwright traces when a test fails.

### Done when

- `pnpm dev` opens the editor; `pnpm typecheck`, `pnpm build`, `pnpm test:unit`, `pnpm test:integration` and `pnpm test:e2e` exit 0.
- The smoke E2E runs without any window appearing on screen.
- The app opens and edits with all network access blocked (automated check).
- The P1.6 gate result is recorded.
- CI passes on `main`.

### Evidence

**2026-12-07, local run** (Windows 11, Intel Core i5-1240P, 8 GB RAM; Node 22.16 for tooling, Electron 45.6.1 with Node 24.23).

Versions (all exact): Electron 45.6.1, electron-vite 6.0.0, electron-builder 26.18.0, Vite 8.4.1, React 19.3.1, BlockNote 0.57.0 (core/react/mantine; 0.57.1 was a day old and held back by pnpm's minimum release age), Mantine 9.9.0, zod 4.6.7, `better-sqlite3-multiple-ciphers` 13.2.0 (SQLite 3.54.1, SQLite3 Multiple Ciphers 2.7.1), drizzle-orm 0.45.4, drizzle-kit 0.31.11 (stable lines; 1.0 is still a release candidate), TypeScript 6.0.3 (7.0 is out, but typescript-eslint supports < 6.1), Vitest 5.1.2, Playwright 1.65.2, pnpm 11.18.0.

Commands, all exit 0:
- `pnpm check` (ESLint with boundary rules, Prettier, license check, `tsc -b`). The boundary rules were proven by probe files: React imported in `packages/model` and a value import of `@mynote/store` in the renderer are both reported.
- `pnpm test:unit`: 2 files, 10 tests (URL policy, bridge payload validation).
- `pnpm test:integration`: 2 files, 19 tests (workspace open, pragmas, writer lock, P1.6 gate).
- `pnpm test:e2e`: 6 tests, stable over 4 consecutive runs. They cover: the window opens off-screen, unfocused and visible to the page; the editor accepts Vietnamese text; the worker answers `ping`; no request is attempted while opening and editing; external navigation, new windows and permissions are refused; the renderer has no Node access and sees only `ping`; quitting releases the workspace lock and reopening keeps the workspace ID.
- `pnpm test:e2e:packaged`: the packaged app (`release/win-unpacked`) opens a workspace through the worker; the driver loads from `app.asar.unpacked`, the worker from inside `app.asar`, migrations from `resources/migrations`.
- `pnpm dev` (hidden windows) builds, starts and creates the workspace with no blocked request; `pnpm dev:web` renders the editor in a browser with no console errors.
- A forced reinstall (`pnpm install --frozen-lockfile --force`) leaves the lockfile unchanged.

**P1.6 gate: passed.** Results, all checked by `tests/integration/store/driver-spike.test.ts` unless noted:
- The driver ships Node-API prebuilds: one binary loads in Node 22 (tests) and in Electron 45 (app and packaged app). No rebuild; `npmRebuild: false`.
- Drizzle's `better-sqlite3` driver works over the fork when the name `better-sqlite3` is aliased to it (pnpm alias for Node, Vite alias in the app bundle).
- FTS5 is compiled in, and `unicode61 remove_diacritics 2` folds Vietnamese accents.
- An encrypted workspace opens with its key and is refused without it (`not-a-workspace`) or with another key (`wrong-key`). Neither the database file nor its WAL file contains the plain text, and WAL works on an encrypted database.
- `VACUUM INTO` from an encrypted database writes a copy encrypted with the same key.
- The online backup API (`db.backup`) **refuses** an encrypted source ("incompatible source and target databases"), so it can never write a plain copy. Backups of encrypted workspaces use `VACUUM INTO` (already the §11.4 design).
- `rekey` **works in WAL mode**: encrypt a plain WAL database, change the key, decrypt again. No switch to DELETE mode is needed.
- `schema.ts` with `meta` generates `migrations/0000_meta.sql`. The migrator applies it at worker start and again as a no-op.
- A hand-written migration with a multi-statement trigger and an FTS5 table (fixture `tests/integration/fixtures/trigger-migrations`) is applied intact.
- The encryption overhead was measured in P2.14: none measurable on the benchmarked operations (P2 Evidence).

Other decisions taken in P1:
- Fonts: the renderer uses system fonts (Segoe UI Variable / Segoe UI), not BlockNote's bundled Inter, whose subset has no Vietnamese glyphs. Nothing is fetched.
- `exactOptionalPropertyTypes` is off for the renderer only, because BlockNote's types do not compile with it.
- Packaged builds ship only the `win32-${arch}` prebuild of the driver (2.5 MB unpacked instead of 34 MB).

Open:
- P1.11: CI has not run yet; it runs on the first push to GitHub. P1 is done when it passes on `main`.
- Seen only through automated checks: no human has yet watched `pnpm dev` open a visible window.

---

## P2 — Block store core

Goal: one page loads from and saves to the `blocks` table one block at a time, durably, with built-in block types. No sidebar or multiple pages yet: the workspace has a root and one starter page.

### Tasks

**Model (`packages/model`)**
- [x] **P2.1 Inline content and block types.** `Inline` type (§6.3); `BlockTypeDefinition` registry interface (§7.2); definitions for paragraph, headings 1–3, bulleted/numbered/check list items, toggle list item, toggle heading, simple table, and the `workspace` root. Each has zod schemas, `contentProps`, `text()`, `links()`, `markdown()`, `canContain`, `loadChildrenWithParent`, `version`. Page props include `aiExcluded` (§6.3). Toggle list items and toggle headings carry an `open` UI-state prop that is saved but never bumps `updated_at` (§6.8).
- [x] **P2.2 Codecs.** Editor block ⇄ row for every built-in type. Round-trip tests: rich text with all styles and links, nested children, simple table with row/column/cell IDs, widths and header flags.
- [x] **P2.3 Ordering.** Wrapper over `fractional-indexing`: key between neighbors, N keys for bulk insert, sibling reconciliation (keep a key if it still sorts between neighbors, otherwise generate). Tests: insert at start/middle/end, many inserts at one spot, bulk paste, ties broken by ID.

**Store (`packages/store`)**
- [x] **P2.4 Schema and migrations.** `blocks`, `block_links`, `applied_batches`, `meta` in `schema.ts` (§6.10); generated migration; custom migration for `blocks_fts` and its triggers (used in P7, created now so the schema is final). Workspace initialization creates the root block and a starter page.
- [x] **P2.5 Load tree.** `loadTree(rootId)`: recursive query (§8.1) returning the live descendants of any root block, stopping below page and database blocks; tree builder sorted by `sort_key` then `id`. Tests load a page and a non-page root.
- [x] **P2.6 Apply changes.** `ApplyChangesRequest` carries the editor's `rootId` (§8.3). One `BEGIN IMMEDIATE` transaction per batch (§8.4): idempotency through `applied_batches`; changes ordered parents-first by the worker, whatever order the renderer sent (§8.4), with foreign keys still checked per statement as a safety net; registry validation (type, schemas, containment); parents exist; no cycles; insert/update with `created_at` / `updated_at` rules (§6.8); soft delete and undelete on re-insert; `block_links` rebuilt for changed blocks only; `text` and `search_text` written by the codec.
- [x] **P2.7 Workspace check.** A `checkWorkspace()` function verifying the invariants (§6.11) and reporting problems; also run at the end of every integration test.

**Renderer (`apps/desktop`)**
- [x] **P2.8 Load into the editor.** Open the starter page: rows → BlockNote blocks via codecs; keep the `id → sort_key` map.
- [x] **P2.9 Change capture.** `onChange` + `getChanges()` → dirty set and deleted set (§8.2); ignore changes MyNote applies itself.
- [x] **P2.10 Save queue.** Flush 300 ms after the last change and at least every 2 s while typing; flush on navigation and before the window closes (the close waits for the acknowledgement). Build the batch (§8.3) with sibling key reconciliation. Status in the UI: Saving…, Saved (only after acknowledgement), Not saved · Retry.
- [x] **P2.11 Failure and recovery.** Keep the dirty set on failure and retry with backoff. On a permanent failure, write the page tree to a recovery file; on the next start, offer to restore it.

**Quality**
- [x] **P2.12 Integration tests.** Idempotent resend; a batch listing new children before their new parent (paste, and Tab under a new block) saves intact; resend with different content refused; invalid props/content refused; containment refused; cycle refused; soft delete then re-insert restores the same ID; `updated_at` unchanged by moves and UI-state props; links rebuilt per block; an acknowledged batch survives killing the worker.
- [x] **P2.13 E2E tests.** Type, reload, content is back; A01 and A02 (§3.6) through save and reload (IDs as specified in §3.1); close right after typing loses nothing; force-kill after **Saved** loses nothing; recovery prompt after a forced save failure.
- [x] **P2.14 Benchmarks and Drizzle gate.** Synthetic fixtures (one 2,000-block page, one 10,000-block page). Measure with Drizzle and with raw prepared statements: apply one changed block, load the 2,000-block page, list 1,000 page rows. Apply the §5.2 rule and record the decision.

### Done when

- Every test above passes; `checkWorkspace()` reports nothing on all test workspaces.
- Budgets met (§12.2): apply one changed block ≤ 5 ms; load a 2,000-block page ≤ 50 ms; no visible typing delay on the 10,000-block page.
- Editing one block writes one `blocks` row (verified by a test that counts written rows).
- The Drizzle gate decision is recorded.

### Evidence

**2026-12-07, local run** (Windows 11, Intel Core i5-1240P, 8 GB RAM; Node 22.16 for tooling, Electron 45.6.1).

Commands, all exit 0:
- `pnpm check` (lint with boundary rules, Prettier, license check, `tsc -b`).
- `pnpm test:unit`: 7 files, 55 tests. Codec round trips for every built-in type (rich text with every style and links, toggles with `open` kept out of the editor props, headings vs toggle headings, a simple table with widths, header flags, cell props and stable row/column/cell IDs); ordering (start/middle/end, 500 inserts at one spot, 1,000 keys for a paste, moves, swaps, ties, 5,000 out-of-order siblings); batch building (split B1, indent B8, deletes, undo re-insert, UI state); the change tracker; the save queue on a fake clock (300 ms debounce, 2 s cap, Saved only after the acknowledgement, resend with the same batch ID, permanent failure → recovery file → removed after a later save, flush before close).
- `pnpm test:integration`: 4 files, 41 tests. P2.12: idempotent resend; children listed before their new parent (paste, Tab under a new block); resend with different content refused; invalid props/content/type refused with nothing written; containment refused (inside a table, a page in a paragraph, retyping a block that has children into a table, upserting a page); cycles refused (in the store and within one batch); changes outside the editor's root refused; soft delete then re-insert restores the same ID and `created_at`; `updated_at` unchanged by moves, reordering and `open`, bumped by content and `checked`; links rebuilt for the changed block only; FTS indexes folded Vietnamese text (`duong den` finds `Đường đến`); applied batches pruned after 7 days; an acknowledged batch survives a crash (database and WAL copied while the connection is still open, then reopened). One changed block writes exactly one `blocks` row (counted with temporary triggers), and a batch that also lists unchanged blocks writes no more. `checkWorkspace()` runs at the end of every block-store test and reports nothing; a separate test corrupts a workspace and gets every problem kind back.
- `pnpm test:e2e`: 14 tests, stable over 3 consecutive runs. P2.13: type, reload, content back with the same IDs; A01 (split keeps the first ID and gives the second a new one, merge keeps the first, undo restores the second block's original ID, redo merges again, saved state matches after reload); A02 (Shift+Enter keeps one block, and after reload it still holds both lines); nesting and a toggle's open state survive a restart (with BlockNote's own localStorage copy cleared, so the state comes from the store); formatted text, a heading and a simple table survive a reload; closing right after typing loses nothing; ending the whole process tree after **Saved** loses nothing; with saves forced to fail, the status shows **Not saved · Retry**, a recovery file is written, the next start offers it, **Restore** saves it and removes the file.
- `pnpm test:e2e:packaged`: the packaged app opens the workspace with the new migrations from `resources/migrations`.

**P2.14 benchmarks** (`pnpm bench`, Node 22.16; synthetic page of 2,000 blocks, one of 10,000, 1,001 pages; medians / p95 in ms):

| Operation | Drizzle | Raw prepared statements | Drizzle ÷ raw | Budget |
|---|---|---|---|---|
| Apply one changed block, plain | 3.28 / 4.68 | 2.59 / 3.69 | 1.27× | 5 |
| Apply one changed block, encrypted | 1.28 / 3.19 | 0.56 / 1.03 | 2.28× | 5 |
| Load 2,000-block page (query), plain | 7.35 / 12.20 | 6.44 / 8.92 | 1.14× | – |
| Load 2,000-block page (query), encrypted | 6.81 / 12.69 | 6.62 / 8.15 | 1.03× | – |
| Load 2,000-block page + tree build, plain / encrypted | 7.63 / 7.22 | – | – | 50 |
| Load 10,000-block page + tree build, plain / encrypted | 42.04 / 44.36 | – | – | – |
| List 1,001 page rows, plain | 1.80 / 2.83 | 0.92 / 1.66 | 1.97× | 20 |
| List 1,001 page rows, encrypted | 1.12 / 1.84 | 0.93 / 1.58 | 1.21× | 20 |

Applying a block is dominated by the `fsync` of `synchronous = FULL`, which is why the plain and encrypted rows differ more between runs than between modes. Encryption adds no measurable cost on these operations.

**Drizzle gate: Drizzle stays on every path.** No operation misses its budget, so the §5.2 rule (switch only when Drizzle is more than 1.5× slower *and* misses the budget) switches nothing.

**Typing on the 10,000-block page** (`pnpm bench:e2e`, the built Electron app, two runs): key press to next frame median 35–37 ms, p95 64–65 ms, max 70 ms; no long task while typing for six seconds with several saves. MyNote's own share is small: change capture 0.1 ms per key (max 0.9 ms), building a batch 2.2–2.7 ms per save (max 6.5 ms). The rest is the editor rendering a 10,000-block document. Passes the §12.2 reading of "no visible delay" (p95 under 100 ms, no task of 200 ms).

Other decisions taken in P2 (recorded in ARCHITECTURE.md, changelog 2026-12-07):
- The worker refuses changes outside the editor's root, and writes nothing for an upsert identical to the stored row.
- Simple table IDs are carried over by position until P4.
- Toggle open state: BlockNote keeps it in localStorage; the renderer copies the stored `open` prop there before loading and reads it back when saving. A click on the toggle button marks the block dirty.
- Closing the window or quitting waits (up to 20 s) for the renderer to save or write its recovery file. Playwright's close goes through `app.quit()`, so the same path is tested.

Open:
- Opening the 10,000-block page takes about 2.7 s from launch to every block rendered, all of it BlockNote rendering. No P2 budget covers it; the 2,000-block first paint (≤ 300 ms) and cold start (≤ 2 s) budgets are checked in P10, together with the virtualized-rendering question in §3.7.
- Shift+Tab on a top-level block moves the focus out of the editor (the browser's default). Keyboard rules belong to P4.
- Recovery files are plain JSON; with the password lock (P9) they must be encrypted. Done in P9: sealed while an encrypted workspace is unlocked.
- Benchmarks of the store ran under Node 22, not inside Electron (same SQLite binary). CI has not run (P1.11).

---

## P3 — Pages and links

Goal: many pages in a tree, with navigation, trash and links that never break.

### Tasks

- [x] **P3.1 Page block.** Model and editor halves (§7.4): title and icon from the store, placement-only saves, `/page`, click and Shift+click, Turn into → Page (same ID, text becomes title, children become the body).
- [x] **P3.2 Page operations in the worker.** Create, rename, move (cycle and containment checks), duplicate (new IDs, remapped internal mentions, "Title (1)"), trash and restore (§6.6), purge, trash list.
- [x] **P3.3 Patches to open editors.** Worker results applied to open editors without undo entries; one page in at most one editor (§8.5).
- [x] **P3.4 Sidebar.** Root's pages and expanded children (pages sitting directly on a page); drag (beside or inside), ⋯ menu (rename, duplicate, move up/down, Move to…, open in side peek, move to trash), Undo notice after a move; Trash view.
- [x] **P3.5 Page view.** Editable title, breadcrumb, side peek with its own save queue, restored reading position.
- [x] **P3.6 Mentions and links.** Inline `mention` (current title or text; struck through when in trash or missing); `/link to page`; Copy link to block; pasting a `mynote://` link inserts a mention; opening a block reveals collapsed ancestors, scrolls and highlights.
- [x] **P3.7 Backlinks.** "Linked from" section per page.
- [x] **P3.8 Deep links.** Strict parsing, single-instance handoff, queue until ready, refuse other workspaces (§9.1).
- [x] **P3.9 Tabs.** Tab strip, `View` history per tab, only the active tab live (flush before switching), open in new tab (Ctrl/middle-click, ⋯ menu), keys, missing-page notice, `ui-state.json` persistence (§9.2).

### Done when

- A13 passes; dropping a page inside itself is refused (part of A15).
- Integration tests: move a linked toggle across pages and restore it from the trash with links intact; duplicate remaps internal mentions; purge leaves links as "missing".
- A18 passes (tabs survive restart with views, history and no lost edits).
- E2E: tree operations survive restart; side peek and reading position; deep link from a second process; foreign-workspace link refused.

### Evidence

**2026-12-07, local run** (same machine as P2: Windows 11, Intel Core i5-1240P, 8 GB RAM; Node 22.16 for tooling, Electron 45.6.1).

Commands, all exit 0:
- `pnpm check` (lint with boundary rules, Prettier, license check, `tsc -b`).
- `pnpm test:unit`: 11 files, 81 tests. New: block links (format, strict parsing that refuses queries, fragments, paths, surrounding text and other schemes; launch-argument lookup), mention remapping in rich text and table grids, duplicate titles, the page block decoding to no props and saving as `place` only, toggles holding pages; the tab reducer (history, peek replacing the view, scroll positions, 50-step cap, new tab behind or in front, close and reopen with 10 kept, last tab falling back to a page, Ctrl+1…9 and cycling, move and duplicate, dropping purged pages, peek width); patch planning for open editors (insert by key, unsaved siblings, only child, removal, moves, Turn into replacement); the change tracker's adopt and forget; the deep-link router (queue until ready, foreign workspace refused, malformed ignored, re-queue after reload); the `ui-state.json` store (one session per workspace, invalid or unreadable content ignored); bridge validation of sessions, positions, icons and IDs.
- `pnpm test:integration`: 5 files, 58 tests. New (17): create at end, before and after; containment (no page in a paragraph, pages in toggles); taken IDs refused; rename and icon with `updated_at`; move with subtree as one row, `updated_at` kept, Undo by exact key; moves into itself or its subpage refused (A15); a linked toggle moved to another page, then its page trashed and restored, then the toggle deleted and re-inserted, with links intact throughout; duplicate copying the live subtree (subpages included, deleted blocks skipped) with internal mentions remapped, outside mentions kept, `Title (1)`, `(2)`, `(3)`; trash list shows only what the user deleted; restore in place, to the nearest live page, to the top level; purge of a trashed subtree with links left as missing; empty trash; the 30-day purge with a page rescued into the trash; Turn into → Page (same ID and key, children become the body; refused outside the editor's root and where pages cannot go); sidebar lists, page paths, breadcrumbs, backlinks (other pages and subpages only, deleted sources excluded). `checkWorkspace()` reports nothing after each.
- `pnpm test:e2e`: 20 tests, stable over 3 consecutive runs. New (6): tree operations in the sidebar (new page, subpage, drag inside, Undo notice, drop into its own subpage refused, duplicate, move up, trash, rename) survive a restart, and Restore from the Trash view; A13 (mentions pasted from `mynote://` links show current labels, follow a rename, a move into the open page appears there as a page block, the block mention opens its page and reveals the block, "Linked from" lists the source, trash strikes mentions through and removes the page block, Restore brings both back with the same IDs, all still there after a restart); `/page` creates and opens a subpage; Copy link to block then paste gives a mention; Turn into page keeps the ID and moves the children into the page; side peek with its own editor and save queue, closing it keeps the main reading position, Back restores it; A18 (three tabs opened behind and in front, one with a side peek, edits in each, Ctrl+Tab and Ctrl+1/2/9, restart: the same tabs, active tab, forward history, peek, scroll position and every edit; a page trashed while its tab is inactive shows the notice, Restore reloads it; Ctrl+W and Ctrl+Shift+T); deep links from a second process (the second instance hands the link over and exits 0; the first opens the block), a link to another workspace refused with a notice, and a link passed at launch opened once the window is ready.
- `pnpm test:e2e:packaged`: passes with the installer's `protocols` entry in place.

Decisions taken in P3 are in ARCHITECTURE.md (changelog 2026-12-07). Not covered by a budget here: P3 adds no §12.2 budget; page operations are single transactions of one row (duplicate: one per copied block).

Open:
- Nobody has watched the app with a visible window yet (all runs hide it); a manual pass over the sidebar, drag indicators and the side peek resizer belongs in the P10 checklist.
- The protocol registration is only configured; the installer has not been run to see `mynote://` open from another app.
- Electron 45's clipboard API is asynchronous and reading it from an unfocused window returns nothing, so the E2E test checks Copy link by pasting.
- Not tested: restoring a page whose page block was deleted in an editor and then pressing undo in that editor may put a second copy of the block there (undo re-inserts an ID the patch already added). P4's block menu work revisits delete and undo of page blocks.
- From the code, not tested: turning a toggle that holds a page into a list item or paragraph makes the store refuse the batch (the save fails and a recovery file is written). P4's Turn into must move such pages out first (§6.5).
- CI has not run (P1.11).

---

## P4 — Editing parity

Goal: daily editing feels like Notion (§3.1–3.5).

### Tasks

- [x] **P4.1 Block selection.** Escape to select, arrows, Shift+arrows, Ctrl+A, Delete, Ctrl+D, Ctrl+C/X/V on blocks, Ctrl+Shift+↑/↓, Tab/Shift+Tab; ignore keys during IME composition.
- [x] **P4.2 Block handle menu.** Turn into (keeps ID, content and children; drops props only the old type had), Duplicate, Delete, Colors, Copy link to block, Move to….
- [x] **P4.3 Keyboard rules.** B1–B10 (§3.1), including slash insertion creating a new ID vs Turn into keeping it.
- [x] **P4.4 Drag and drop.** Containment rules, cycle refusal, drop indicator, autoscroll, one undo step.
- [x] **P4.5 Simple tables.** T2–T6 (§3.3): keys, header row/column, row/column menus, resizing, rectangular paste with size limits and a notice.
- [x] **P4.6 In-app clipboard.** Internal block format plus HTML and plain text; exact characters for a partial text selection; new IDs and remapped links on paste.
- [ ] **P4.7 Notion clipboard import.** Capture sanitized clipboard samples from a Notion sandbox (text selection, two blocks, closed toggle, table, YouTube mention, database reference) with personal and workspace IDs replaced consistently; parser with limits, issues and fallback (§3.5, §11.1); fallback block for unsupported types; Paste report.

### Done when

- A01–A09, A11 and A15 pass (automated parts); manual checklist items for A14 (Telex/VNI) and A17 (real Notion paste) recorded.
- Sanitized Notion clipboard fixtures in `tests/fixtures/notion/` all parse without throwing.

### Evidence

**2026-12-07, local run.** Same machine as P2 and P3: Windows 11, Intel Core i5-1240P, 8 GB RAM, Node 22.16 for tooling, Electron 45.6.1.

All of these exited 0:

- **`pnpm check`**: lint, Prettier, license check and `tsc -b`. Two exact pins were added, `prosemirror-state` 1.4.4 and `prosemirror-model` 1.25.13, the same versions BlockNote resolves to, so there is one copy of each.
- **`pnpm test:unit`**: 14 files, 112 tests. New:
  - Fragments: page blocks carried by ID, new IDs on paste with internal mentions remapped (rich text and table cells), outside mentions kept or turned into text, and the registry's check of untrusted fragments (unknown types, bad props, containment, depth 64, 2,000 roots).
  - Migration IDs: stable, a valid version 8 UUID, different per source.
  - Table matching: a row inserted at the top together with a column in the middle; rows swapped while one is edited; deletions.
  - The fallback block codec, including the 256 KiB limit.
  - The Notion parser on all 8 fixtures (text selection, two blocks, closed toggle, toggle missing a child, table, YouTube mention, database reference, image and callout), each checked against the registry. Also: links between blocks copied together, bad input never throwing, the 8 MiB, 64-level and 2,000-root limits, and ID normalization.
  - The sample sanitizer.
  - Block selection moves (visible order, closed toggles, extending past the first sibling to the parent, select all, the block after a delete).
  - Spreadsheet text parsing with quoted cells, and range paste into a table: growth, kept cell colors, row, column and cell limits.
- **`pnpm test:integration`**: 5 files, 60 tests. New: a pasted copy of a page at a given place keeps its title, including a copy inside the original, and places that cannot hold pages are refused. A page cut in one editor comes back with its ID and body through `revive`, including one under a deleted toggle; ordinary blocks and purged IDs are refused.
- **`pnpm test:e2e`**: 30 tests, stable over 3 consecutive runs. The 10 new tests are in `tests/e2e/editing.spec.ts`:
  - **A01, A02.** Split and merge, undo and redo with the same IDs; Shift+Enter.
  - **A03.** `/heading 2` on an empty line is a new ID; Turn into keeps the ID; Enter after a heading gives a paragraph.
  - **A04.** `- `, Enter, Enter on an empty bullet, Tab and Shift+Tab, all with kept IDs.
  - **A05.** Five characters copied exactly; Escape then Shift+Up selects two blocks; Ctrl+D copies them in order with new IDs; one undo removes the copies; arrows, Delete and Enter in block mode.
  - **A06, A07.** A closed toggle and a table that mentions it, copied as blocks: the hidden child comes along, and the pasted table points at the pasted toggle. Both survive a reload.
  - **A08.** Migration paste of a toggle, then separately of a paragraph that links to it: the link reconnects. A second migrated copy gets a fresh ID. With the mode off, the link points at the original.
  - **A09.** Enter moves down a cell; Shift+Enter is a line break in the cell; Enter in the last row and Tab in the last cell add nothing; a spreadsheet range grows the table; Duplicate row and Header row; all survive a reload.
  - **A11 and Notion paste.** A closed toggle with its children, styles, a link, a table with a header row, and a database reference shown as a placeholder with a Paste report entry `reference-only`; all survive a reload.
  - **A15.** Two selected blocks moved into a toggle with Tab, with Ctrl+Shift+Up, and by dragging the handle of the second, each undone in one step. A page indented under a list item goes back out but stays inside a toggle. Turning a toggle that holds a page into a paragraph moves the page out right after it. This resolves the open item from P3.
  - **Pages in the clipboard.** Copy and paste of a page block copies the page; the handle menu's Duplicate gives "Title (1)"; cut on one page and paste on another keeps the ID and body without a trash notice; Move to… sends a block to another page.
- **`pnpm test:e2e:packaged`**: passes.

Decisions taken in P4 are in ARCHITECTURE.md (changelog 2026-12-07).

Open:

- **P4.7 is not ticked.** The fixtures in `tests/fixtures/notion/` were written by hand after Notion's known record shapes; none were captured from a real Notion sandbox, which needs the user's Notion. Development builds can capture a sanitized sample: type `/capture` in the slash menu, then paste. Real samples replace the hand-written ones, and any shape the parser misses gets fixed then.
- **Manual checks not recorded yet:**
  - A14: Telex and VNI typing. Block-mode keys ignore input-method composition, but nobody has typed with Unikey yet.
  - A17: a real Ctrl+C in Notion, then Ctrl+V in MyNote on Windows. The same capture records the formats received and whether the event was trusted.
- **Not automated:**
  - Autoscroll while dragging (hidden windows have no real drag near the edges).
  - Column resizing, which is BlockNote's own.
  - The Header column toggle.
- **Pages in an undo step.** Pages placed by a paste or duplicate arrive through the worker, so undo removes the pasted ordinary blocks but not the pages.
- **From the code, not tested:** the guard that removes a page block with an unknown ID. It covers the P3 open item about undo after a restore putting back a second copy of a page block.
- **Visible-window pass.** Nobody has watched the block selection, menus and drag indicator in a visible window yet; that belongs in the P10 manual pass.
- **CI** has not run (P1.11).

---

## P5 — Databases

Goal: `/table view` and `/list view` with records as pages (§6.7).

### Tasks

- [x] **P5.1 Database block** (model and editor halves); records as page rows under it.
- [x] **P5.2 Schema editing**: properties and options with IDs; rename, change type, delete, reorder.
- [x] **P5.3 Views**: Table (TanStack Table) and List over the same records; view tabs; toolbar for filters, sorts, grouping and visible properties; widths saved per view.
- [x] **P5.4 Query** in the worker with the §6.7 semantics and paging ("Load more").
- [x] **P5.5 Records**: open in side peek with properties above the body; new records take group/filter values; delete moves to trash with Restore.

### Done when

- A12 and D1–D5 pass.
- Budget: a 1,000-record view (filter + sort + first 50) ≤ 30 ms.
- Editing a paragraph on the page hosting a database writes no record rows (test).

### Evidence

**2026-12-07, local run.** Same machine as P2–P4: Windows 11, Intel Core i5-1240P, 8 GB RAM, Node 22.16 for tooling, Electron 45.6.1. One new dependency, `@tanstack/react-table` 8.21.3 (MIT), pinned exactly.

These exited 0:

- **`pnpm check`**: lint, Prettier, license check and `tsc -b`.
- **`pnpm test:unit`**: 15 files, 127 tests. New in `tests/unit/model/database.test.ts` (15):
  - The default database (Name and Status with its three groups) and the schema checks: one title property, unique IDs, operators that fit their type, grouping by groupable types only, Status options in groups.
  - Strict writes (numbers, options, multi-select without repeats, real calendar days, an unchecked box and empty text stored as nothing) and lenient reads under another type.
  - Queries: manual order and paging with "more"; text matching that ignores case and Vietnamese accents; all filters must match and an unfinished filter hides nothing; dates as days and numbers as numbers; empty values last in both directions and options in option order; groups in option order with every option listed and the empty group last; values read under a changed type; new records taking their group's and filters' values.
  - Schema editing: retyping drops filters and grouping that no longer fit and keeps options for the way back; deleting a property or an option cleans the views; views added, changed and deleted, with per-view column order, visibility and width.
- **`pnpm test:integration`**: 6 files, 76 tests. New in `tests/integration/store/databases.test.ts` (16), each followed by the workspace check:
  - Creating a database and records is one row each; records do not load with the hosting page.
  - Values that do not fit the schema, records outside databases, and ordinary blocks inside a database are refused.
  - **D5**: a page inside a record inside a database inside a page, with the breadcrumb listing the database.
  - **D3**: setting Status is one row of the record and leaves its body untouched; the record moves to the new group.
  - Schema and view changes write only the database block; `updated_at` moves for the schema and not for views.
  - **D2**: Table → List → Table keeps filters, sorts and grouping. **D4**: a filter hides records and writes nothing; clearing it shows them again.
  - 120 records page as 50 + 50 + 20.
  - **Editing a paragraph on the page that hosts a database writes one row, and the database and record rows stay exactly the same.**
  - A hosting editor can only place the database block (an upsert is refused); delete and undo bring it back with its records.
  - Record trash and restore; duplicating a database copies its records and their bodies; a cut database comes back with its ID; records of a database purged after 30 days are rescued into the trash.
- **`pnpm test:e2e`, the 5 new tests in `tests/e2e/databases.spec.ts`**, passed 3 times in a row (`--repeat-each=3`, 15 of 15):
  - **D1.** `/table` makes a simple table; `/table view` and `/list view` make databases. Typing in the database title and in a new record's title cell (Backspace included) stays in the database. After a restart both databases are back, and the records are not editor blocks.
  - **A12.** Group by Status; changing Gamma's Status to Done moves it to the Done group, and its body in the side peek is untouched; a "Status is not Done" filter hides it while every record stays live; Table → List → Table keeps the filter and the grouping; a second view (List) shows all three records; clearing the filter brings Gamma back; a restart keeps the groups.
  - **P5.5.** **+** in the Done group makes a Done record; changing Status in the side peek regroups it in the view; renaming in the peek renames the row; Delete puts the record in the trash and Restore brings it back with its values.
  - **P5.2.** A Number property added, renamed, filled in (`12,5` reads as 12.5), sorted, then changed to Text with the value kept; a Select property whose option is made from the cell picker; Hide in this view; Delete property (two clicks); a column resized by dragging keeps its new width in the view.
  - **Load more**: 63 records show 50, then all 63. Duplicate from the block handle copies the database as "Tasks (1)" with all 63 records. **D5** in the app: `/page` in a record opened in the side peek; the new page's breadcrumb lists the page, the database and the record, and the database crumb opens the page at the database.
- **`pnpm test:e2e:packaged`**: passes.
- **`pnpm bench`** (not in CI): 1,000 records, two filters (Status is not In progress, title contains "viec"), sorted by a number, first 50 of 167:

  | Workspace | Median / p95 (ms) | Budget (ms) |
  |---|---|---|
  | Plain | 3.93 / 8.33 | 30 |
  | Encrypted | 3.89 / 8.32 | 30 |

Not passing on this machine, and why:

- **`pnpm test:e2e` as a whole: 29 of 35 passed.** The 6 that failed are the tests that use the system clipboard (A05, A06/A07, A08, cut and paste of a page block, A13, `/page` with Copy link to block): every paste came back empty. The Windows clipboard on this machine was failing at the time for any program (`Set-Clipboard` in PowerShell: "Requested Clipboard operation did not succeed"). The same 6 fail the same way on the previous commit (73acead) built in a separate worktree, so they do not come from this change. They must be rerun once the clipboard works, or in CI.

Decisions taken in P5 are in ARCHITECTURE.md (§5.1, §6.7, §7.4, §8.7; changelog 2026-12-07).

Open:

- ~~**Clipboard E2E rerun**~~: done 2026-12-08 with the P6 run. All 39 E2E tests passed, the 6 clipboard tests included, once the Windows clipboard worked again.
- **Not built yet:** dragging records to reorder them or to move them between groups, and Notion-style keyboard moves between cells. Records keep their manual order; cells are edited by clicking.
- **Visible-window pass.** The database UI has only been driven through hidden windows. Layout, dark-mode colors and popovers near the window edge belong in the P10 manual pass.
- **Linked views** (one database shown on several pages) stay Next tier (§6.7).
- **CI** has not run (P1.11).

---

## P6 — Media

Goal: local images and files, explicit link previews (§10).

### Tasks

- [x] **P6.1 Asset store** (hashing, staging, type sniffing, size limit, startup cleanup) and `mynote-asset://` protocol.
- [x] **P6.2 Image and file blocks**: paste, drop, `/image`, `/file`; Save a copy…, Show in folder.
- [x] **P6.3 Link menu**: Dismiss, Mention, Bookmark, Embed; nothing fetched before a choice.
- [x] **P6.4 Preview fetcher** with the network guards in §10; preview images stored as assets.
- [x] **P6.5 Bookmark, embed and web mention**; player window without the app bridge.

### Done when

- A10 passes; previews read after restart with the network blocked.
- Integration tests: duplicate bytes stored once; interrupted writes cleaned up; private addresses refused before any request; redirect, size and time limits.

### Evidence

**2026-12-08, local run.** Same machine as P2–P5: Windows 11, Intel Core i5-1240P, 8 GB RAM, Node 22.16 for tooling, Electron 45.6.1. No new dependency: the fetcher uses Node's `http`, `https`, `dns`, `net` and `zlib`.

These exited 0:

- **`pnpm check`**: lint, Prettier, license check and `tsc -b`.
- **`pnpm test:unit`**: 17 files, 150 tests. New:
  - `tests/unit/model/media.test.ts` (11):
    - Media types come from the bytes. PNG, JPEG, GIF, WebP, AVIF and BMP are images; PDF, ZIP, MP4, SVG and text are not.
    - Web addresses: http and https with a host only, no user name.
    - YouTube IDs from watch, short, Shorts and embed links, and the privacy-enhanced player URL.
    - Image, file, bookmark and embed props round-trip through the editor with unset values left out, and their schemas refuse bad IDs, `javascript:` links and non-YouTube embeds.
    - Search text and Markdown for media blocks, the asset references of a block, and web mentions round-trip through the editor format.
  - `tests/unit/desktop/media.test.ts` (12):
    - Refused addresses: loopback, private, link-local (the cloud metadata address), CGNAT, multicast, documentation and broadcast. In IPv6: `::1`, unique local, link-local, NAT64, 6to4, and IPv4-mapped forms both dotted and in hex.
    - Page heads: Open Graph first, relative images resolved, entities decoded, `javascript:` images dropped.
    - Asset URLs name an ID and nothing else. Non-images are served as `nosniff` bytes in a sandbox.
    - The URL policy allows `mynote-asset://asset/…` and no web address.
    - Payloads: bytes only from paste and drop; web addresses only for previews, the player and links; the main-only worker operations refused.
- **`pnpm test:integration`**: 8 files, 96 tests. New:
  - `tests/integration/store/assets.test.ts` (8):
    - A file is stored under its hash with its sniffed type, and nothing is left in staging.
    - **Duplicate bytes are stored once**: one row and one file.
    - A file over the limit is refused and leaves nothing behind.
    - A missing or damaged file is rewritten when the same bytes come again.
    - A 3 MB chosen file is streamed in, verified, and matched to an identical earlier copy. Folders, missing files and files over the limit are refused.
    - **What an interrupted write left in staging is removed at open.**
    - Missing files are reported.
    - Image, bookmark and web mention blocks save as one row each and pass the check. An image whose asset is unknown is reported as `missing-asset`.
  - `tests/integration/previews/fetcher.test.ts` (12), against a local HTTP server with DNS answers supplied by the test:
    - **Private and loopback answers are refused before any request**: the server saw 0 requests. A mixed answer (one public address, one private) is refused too.
    - IP literals, `localhost`, `.local` names and `file:` are refused with no request.
    - **Every redirect is checked again**: one that leads to a private address is refused after only the first request. A redirect to `file:` is refused.
    - The connected address is checked: a connection the rule does not allow is closed.
    - **At most 3 redirects** (3 arrive, 4 are refused). **A page is read up to the size limit** and still gives its title. **The time limit** applies to a server that never answers and to one whose body never ends.
    - The preview image is stored only when its bytes are an image within the limit.
    - A gzip page is decoded. The request carries no cookie and no referrer.
    - With no title, the preview falls back to the host name. YouTube is read through oEmbed with its thumbnail stored. Only YouTube embeds, and a failing page is reported.
- **`pnpm test:e2e`: all 39 tests passed**, including the 6 clipboard tests left open in P5. The 4 new tests in `tests/e2e/media.spec.ts` also passed 3 times in a row (`--repeat-each=3`, 12 of 12):
  - **A pasted screenshot** becomes an image that loads from the asset protocol. Pasting the same bytes again adds a block but no file. Two files in one paste are undone in one step. Text that comes with a picture of itself pastes as text. After a restart the images load and no request was blocked.
  - **`/image` and `/file`** take the file from the system dialog (mocked):
    - An image and its caption, edited in its panel.
    - A PDF as a file block with name and size.
    - **Save a copy…** writes identical bytes, and **Show in folder** names the stored file.
    - A cancelled dialog adds nothing.
  - **Dropped files** go right after the block under the pointer.
  - **A10**, with previews pointed at a local stand-in for the web:
    - Pasting a link opens the menu (no Embed for a non-YouTube link). Typing closes it, keeps the link, and fetches nothing.
    - **Mention** turns a YouTube link into a web mention with its title and thumbnail. **Embed** turns a line into an embed with title, author and provider. **Bookmark** gives title, description, site and image.
    - **↻** fetches again. A failed preview keeps the link and says why.
    - **Play** opens the privacy-enhanced player in an in-memory session with no preload.
    - **After a restart without the stand-in web**, the mention, embed and bookmark show their stored titles and images. The stand-in got no further request and the app blocked none.
- **`pnpm test:e2e:packaged`**: passes, now also storing an image through the bridge and decoding it from `mynote-asset://` in the packaged runtime.

Decisions taken in P6 are in ARCHITECTURE.md (§4.1, §6.9, §6.11, §7.4, §8.7, §10; changelog 2026-12-08).

Open:

- **Real web, by hand (P10 manual pass).** Previews have only been fetched from the local stand-in. Still to check by hand:
  - A real YouTube link and a few real sites (Vietnamese news sites included, for character sets).
  - **Play** in a visible window: whether YouTube accepts the player with its own origin as referrer.
- **Visible-window pass.** Media blocks were driven through hidden windows and checked in one screenshot. Large images, dark mode and the link menu near the window edge belong in the P10 manual pass.
- **Not built yet:**
  - A drop indicator for files (they go after the block under the pointer).
  - Resizing images.
  - Removing assets no block refers to, planned with the trash purge (§6.9).
  - Notion media in a paste stays a placeholder with `missing-asset`: the clipboard has only its address (§3.5). Attachments arrive with the P8 import.
- **Encrypted assets** come with the password lock (P9.4). Done.
- **CI** has not run (P1.11).

---

## P7 — Search

Goal: search as you type (§6.9).

### Tasks

- [x] **P7.1 Query** over `blocks_fts` with the matching rules (accents optional without accents, exact with accents; titles first; deleted content skipped).
- [x] **P7.2 Search dialog** (Ctrl+P / Ctrl+K) opening the page at the highlighted block.

### Done when

- Vietnamese examples pass with and without accents.
- Budget: ≤ 50 ms over 100,000 blocks.

### Evidence

**2026-12-08, local run.** Same machine as P2–P6: Windows 11, Intel Core i5-1240P, 8 GB RAM, Node 22.16 for tooling, Electron 45.6.1. No new dependency.

These exited 0:

- **`pnpm check`**: lint, Prettier, license check and `tsc -b`.
- **`pnpm test:unit`**: 18 files, 163 tests. New: `tests/unit/model/search.test.ts` (13):
  - Query words: split on anything but letters and digits, lowercased, deduplicated. đ counts as an accent, and decomposed input reads like composed input. Every word goes to FTS5 as a prefix, quoted, so `OR` or `*` typed are plain words.
  - Rules: every word starts a word of the text. Without accents, any accents match ("tieng viet" finds "TIẾNG VIỆT", "da nang" finds "Đà Nẵng"). With accents, exactly those accents ("bạn" is not "bán", "đi" is not "di", "viêt" is not "việt"). Mixed queries, decomposed text and other scripts work.
  - Scores rank whole words above prefixes and short texts above long ones. Snippets keep short text whole and cut long text around the first match at word boundaries.
- **`pnpm test:integration`**: 9 files, 109 tests. New: `tests/integration/store/search.test.ts` (13):
  - **The Vietnamese examples, with and without accents**: ban / bạn / bán / bằng, đi / di / Đà Nẵng, tiếng Việt in any case. Words must start words of the same block.
  - Each result carries the page to open, its icon, the path above it and the matched ranges.
  - **Page titles first**, a title equal to the query at the top. Whole words rank above prefixes.
  - **Deleted blocks and everything inside a deleted page are left out**, and found again after Restore.
  - Records are found by title, and blocks inside records with the database in the path.
  - The index follows edits and renames. The 50-result limit holds.
  - **An accented word is found behind 400 newer blocks** that differ only in accents.
  - Decomposed text is found. Search text from an older version is refreshed once at open: before that, an accented query missed it and the check reported `derived-text`.
  - **A workspace made with the migrations before 0004 is upgraded**: both indexes are rebuilt, find old and new rows, and pass the check. A damaged index is reported as `search-index`.
- **`pnpm test:e2e`: all 41 tests passed.** The 2 new tests in `tests/e2e/search.spec.ts` also passed 3 times in a row (`--repeat-each=3`, 6 of 6):
  - Ctrl+P opens the dialog with the focus in it, listing pages. The rules hold in the app: "han chot ban" finds the deadline with Hạn, chót and bàn highlighted, and with its path. "bán" finds only the shopping line, "ban" finds both.
  - Page titles come first, and "No results" shows when nothing matches. Escape gives the focus back to the editor.
  - **Ctrl+K, arrows and Enter open the page at a block inside a closed toggle**, 300 blocks down: the toggle opens, the block is scrolled into view and highlighted for a moment.
  - Shift+Enter opens the side peek and a click opens a page. Ctrl+T opens the result in a new tab in front.
  - Text just saved is found. A page moved to the trash is left out, and so is its text.
- **`pnpm bench`** (search over 103,011 blocks: 1,011 pages and ten pages of 10,000 blocks built from 20 repeated words, so common words match nearly every block). Median / p95 in ms, budget 50:

  | Query | Plain | Encrypted |
  |---|---|---|
  | `ghi` | 10.8 / 17.7 | 7.3 / 10.3 |
  | `d` | 13.7 / 15.3 | 11.1 / 13.3 |
  | `quan trong` | 28.3 / 44.9 | 18.5 / 25.9 |
  | `quan trọng` | 18.6 / 24.9 | 7.8 / 18.6 |
  | `dự án mới` | 16.3 / 19.9 | 15.0 / 17.7 |
  | `dự an` | 17.7 / 19.6 | 12.4 / 16.3 |
  | `trang 5` (titles) | 16.6 / 24.4 | 15.9 / 17.0 |
  | `trống` (an accented word whose unaccented form is in every block) | 4.3 / 6.4 | 3.9 / 5.6 |
  | `zzz` (nothing) | 8.2 / 9.7 | 8.9 / 10.0 |

  - **How the budget was met.** The first version ranked every match by bm25: 90–125 ms plain and up to 260 ms encrypted.
    - Without prefix indexes, a short word made FTS5 merge every word starting with it: up to 460 ms encrypted.
    - The title query scanned the whole table: a partial index is not used with a bound `type IN (?)`.
    - A join of the two indexes, tried for mixed queries, was slower still.
  - **Index size**, the cost of the prefix indexes: each index is 17.6 MB here for 6.0 MB of block text. The fixture's tiny vocabulary may overstate this; real notes will be measured in P10.
- **`pnpm test:e2e:packaged`**: passes. The packaged build carries migration 0004 in its resources folder and opens its workspace through it.

Fixed along the way: the highlight of a block opened from a link was dropped within a frame. ProseMirror redraws a block whose DOM attributes change, so it is now drawn by a style rule. This affects mentions, backlinks and deep links too.

Decisions taken in P7 are in ARCHITECTURE.md (§6.2, §6.9, §6.10, §6.11, §9.2; changelog 2026-12-08).

Open:

- **Manual pass in a visible window (P10)**: typing a query with Telex and VNI while results update, and how the dialog looks in dark mode.
- **Index size on real notes** (P10, with the budgets).
- Search sees what blocks expose as text: database cell values other than titles, and the text inside files, are not searched.
- **CI** has not run (P1.11).

---

## P8 — Import, export, backup

Goal: bring data in, get it out, keep it safe (§11).

### Tasks

- [x] **P8.1 Safe ZIP reader** and tolerant HTML parser.
- [x] **P8.2 Notion HTML export** import in two passes, databases with property types, attachments as assets, import report, `import_runs` and `import_origins`, source timestamps when available.
- [x] **P8.3 Markdown and CSV** import (CSV asks for title column and column types).
- [x] **P8.4 Native archive** export and open-as-new-workspace with checksum verification.
- [x] **P8.5 Backup and restore** into a new folder; switch workspace and back to the default.
- [ ] **P8.6 Markdown export** of a page.

### Done when

- A16 passes.
- Archive round trip reproduces every row (IDs, timestamps, trash state), every asset hash and every link.
- ZIP traversal, absolute names and expansion bombs are refused.

### Evidence

- **P8.1** (2026-12-08): `@mynote/import/files` (Node only; the renderer may not import it, by lint rule) holds the ZIP reader and the HTML parser.
  - ZIP: no dependency, Node's `zlib` (`inflateRaw` with `maxOutputLength`, `crc32`). Random access through a `ZipSource` (a buffer in tests, a file handle in the worker), so a large export is never read whole. The whole central directory and every local header are checked before an entry is read. Refused, each with a code and a unit test: traversal, absolute, drive-letter and UNC names, control characters, names nested past 64 folders, two names that are one file on Windows, a local header naming another file, encrypted entries, compression other than stored and deflate, more than 100,000 entries, an entry over 512 MiB or an archive over 16 GiB uncompressed, an expansion ratio over 200 (entries above 1 MiB), overlapping entries, a size that lies, and a bad CRC. ZIP64 and code page 437 names are read.
  - HTML: parse5 8.1.1 (MIT), copied into plain read-only objects without recursion. Scripts, styles, frames, objects, SVG, MathML and comments are dropped; nesting past 256 levels and files past a million nodes are cut and flagged; files over 64 Mi characters are refused.
  - Checked by hand against a real Notion export of a test page with every block and property type (all 13 entries read and pass their CRC; every page parses with its title). Notion writes everything at the top level of the ZIP, sets the UTF-8 flag only on non-ASCII names, and uses data descriptors.
  - Notion's per-block creation times (open question §15.5): the HTML export has none, and the Notion connector's page reads give created and edited times for pages and database records only. The app makes no remote requests, so imports keep source times for pages and records and use the import time for other blocks.
- **P8.2** (2026-12-08): Sidebar → **Import** → Notion export (HTML, ZIP). The main process shows the file dialog; the worker reads the ZIP, converts it in two passes (`planNotionImport`, `@mynote/import/files`) and writes it with `writeImport` (`packages/store/src/imports.ts`) in one transaction, with an `import_runs` row (the report) and `import_origins` for every Notion ID (migration `0005_imports`). The first imported page opens; a notice sums up the import and its Details open the report.
  - Pass 1 reads every page file for its ID, title, icon, subpage blocks, databases (with record IDs), record property cells and block IDs. Parents come from subpage blocks and database rows, then from folders (exports made with "Create folders for subpages"). Pass 2 converts from the roots down; local IDs are a hash of the run and the Notion ID, so links resolve in any order.
  - Blocks: paragraphs, headings, the three list types with nesting and `start`, toggles and toggle headings, simple tables (header row and column, widths), images and files (stored as assets from the ZIP, `source: 'import'`), bookmarks, YouTube embeds, subpages and databases. Quotes, callouts (icon and colour kept), dividers, code (language kept), equations and tables of contents become read-only fallback blocks, as for a Notion paste; columns are flattened. Inline: bold, italic, strike, underline, code, text and background colours, web links, inline equations as code, and links to pages or blocks in the export as mentions (others keep their text).
  - Databases: columns from the table, types from the records' property rows. Text, number, select, multi-select, status, date, checkbox and URL map directly; status groups come from Notion's default colours (gray: To-do, green: Complete, others: In progress); every other type keeps its displayed text. Values come from the record pages (typed: `<time datetime>`, checkbox state, option names and colours), never from the CSV. Dates keep their first day. A record's "Created time" becomes its `created_at`. Each database gets one Table view.
  - Report: counts, then issues with up to ten examples: columns flattened, properties kept as text, simplified dates, invalid values, missing files, records without a page, links outside the export, files no page uses, files that are not pages.
  - Tests: 23 unit tests on two sanitized real exports (`tests/fixtures/notion-export/`, workspace IDs removed) and hand-built cases (folders, a missing record page, files outside the export, web images, links outside the export, pages that name each other, unknown blocks, number formats); 8 integration tests (placement, runs and origins, mentions and backlinks, search, database queries, assets stored once, record times, nothing written when one block is invalid); 2 E2E tests (import, report and restart; a file that is not a ZIP, and cancel).
  - The worker answers operations asynchronously now (an import reads the file in pieces); the main process gives the import 30 minutes instead of the usual 30 seconds.
- **P8.3** (2026-12-08): Sidebar → **Import** → Markdown files (.md, ZIP), Markdown folder, CSV as a database. The importers share `plan.ts` (blocks, origins, report, derived IDs) with the Notion one and are written by the same `writeImport`.
  - Markdown: marked 18.4.0 (MIT, no dependencies) as a lexer only; its tokens are read, nothing is rendered. Pages nest by folder, and a folder next to a page of the same name ("Plans.md" and "Plans/") holds that page's subpages; several top-level pages arrive under one page named after the folder or ZIP. Titles come from front matter, else a leading `# heading`, else the file name (Notion's trailing page ID removed). Links to other files (relative paths, a leading `/` for the top, `[[wiki links]]` by name) become mentions; links to files not in the import keep their text. Images and attachments next to the files become assets; web images stay links (no web requests). Lists, to-dos, headings, tables and YouTube links map to MyNote types; code, quotes (with `> [!NOTE]` alerts as callouts) and dividers become fallback blocks; HTML keeps its text.
  - Files on disk: a folder is listed without hidden files and folders and without following links or junctions; every read checks that the file's real path is still inside the chosen folder (a junction inside it could otherwise lead out; an integration test proves it). Loose files must come from one folder; their images are found next to them.
  - CSV: RFC 4180 (quotes, doubled quotes, line breaks in fields), comma, semicolon or tab from the header, UTF-8 or else Windows-1252 (reported). The dialog lists the columns with sample values; every column starts as Text and the first as the title (nothing is inferred), and asks how dates (day or month first) and numbers (1,234.5 or 1.234,5, suggested from the delimiter) are written. The main process keeps the chosen path and gives the renderer a token. The file becomes a page holding a database, one record per row; rows with no value are left out; values that do not fit their type are left empty and listed with the column and value; select options get colours in turn. Limits: 64 MB, 100,000 rows, 200 columns.
  - Tests: 11 Markdown and 11 CSV unit tests (every block, titles, nesting, links and wiki links, assets, paths outside the import, ZIP, parser limits; quoting, delimiters, encodings, numbers, dates, values, limits); 4 integration tests (folder listing and junctions, a folder import with backlinks, assets and search, loose files, a CSV database query); 4 E2E tests (folder, files with an image, CSV with the column dialog and report, cancelling the dialog).

- **P8.4** (2026-12-08): Sidebar → **Import & export** → Export everything (MyNote archive), Open a MyNote archive. The sidebar button is now "Import & export".
  - Format (`@mynote/import/files/archive.ts`): `manifest.json` (format, version 1, app, workspace ID, counts, the block files in order, size and SHA-256 of every other file, written last), `meta.json`, `blocks/NNNN.jsonl` (every row with `seq`, trash included, 20,000 rows or 64 MB a file), `assets.jsonl`, `imports.json` (runs and origins), `assets/<sha256>` (stored, not deflated). Text, search text and links are not in it; they are derived again. Applied batches are left out (they only stop resent saves). The ZIP writer (`zip-writer.ts`, no dependency) writes sizes and CRCs in the local headers, stores entries that would not shrink or would expand past half the reader's ratio limit, and adds ZIP64 records only when needed; it writes to `<file>.partial` and renames when complete.
  - Export: the main process asks where, saves the window's edits, then the worker reads every row in one transaction (`collectWorkspaceRows`) and writes the archive, checking each asset's hash as it goes. A workspace with more than 99,000 files is refused with a message: one archive cannot hold them (the reader's entry limit).
  - Open: a ZIP, then an empty folder (or a new one). The archive is checked whole before anything is written: the safe ZIP reader's limits, then the manifest, that the files are exactly those it lists, every row file's checksum, the rows' shape, the counts, and that asset rows and files match. `restoreWorkspace` (store) then checks every block against the registry (type, settings, content, position), writes the asset files (their hashes checked again), creates the database, inserts the rows with foreign keys checked at commit, derives links and search text, and runs the workspace check. Any failure leaves the folder as it was. IDs, timestamps and the workspace ID are kept: an archive is the same workspace (since P8.5, a copy whose ID is already known on this device gets a new one).
  - Switch to it: the main process saves the window's edits, closes the workspace, starts the worker on the new folder (back to the old one if it does not open), records `workspaceDir` in `settings.json` and reloads the window. Switching back to the default workspace came with P8.5.
  - Tests: 11 integration tests on the archive (a round trip that compares every row of `blocks`, `block_links`, `assets`, `import_runs`, `import_origins` and `meta`, asset hashes, trash and search; a folder that is not empty; then refusals: no manifest, another format, a newer version, a changed file, a damaged asset, files not listed or missing, counts, rows of the wrong shape, unsafe names, and blocks the registry refuses or that do not form a tree, each leaving the folder as it was); 4 on the ZIP writer (methods, names, ratio, ZIP64 past 65,535 entries, unsafe names); 2 E2E tests (export with an unsaved edit, open, switch, restart; a file that is not an archive and a folder that is not empty).

- **P8.5** (2026-12-08): Sidebar → **Import & export** → Back up now, Restore a backup; the workspace name at the top of the sidebar is now the workspace menu.
  - Backup (`packages/store/src/backup.ts`): a folder `MyNote backup YYYY-MM-DD HH-mm` (` (2)` and so on when taken) inside a folder the person chooses, written as `<name>.partial` and renamed when complete. `VACUUM INTO` copies the open database in one snapshot (the workspace stays open; the online backup API refuses an encrypted source, P1.6); the copy is switched to `journal_mode = DELETE` so it is one file, and must pass `integrity_check` and `foreign_key_check`. The asset files its `assets` table names are copied and hashed; a file missing or damaged in the workspace is left out and counted, and the notice says so. `backup.json`, written last and synced, holds format, version 1, app, time, workspace ID, the newest migration, counts, and the size and SHA-256 of every file.
  - Restore: a backup folder, then an empty folder. `backup.json` is checked (format, version, shape, only paths MyNote writes, no duplicates, one database), then every listed file's size, before anything is written. The files are copied and hashed again as they land (assets through the staging folder), the copy must pass SQLite's checks, must not come from a newer MyNote (its newest migration against the app's), and must match the manifest's workspace ID and counts. It is then opened once (migrating an older copy, refreshing search text) and must pass the workspace check. Any failure leaves the chosen folder as it was. The open workspace is never touched.
  - Workspace identity: a restored backup or opened archive whose workspace ID is already known on this device (the open workspace or one in the recent list) gets a new ID, so the copies never share tabs (`ui-state.json`) or `mynote://` links; the notice says the copy is kept apart. On another computer the ID is kept.
  - Workspace menu (`WorkspaceMenu.tsx`): the open workspace's name (MyNote for the default one, otherwise its folder's name), then the default workspace and recently opened ones whose folder still holds a database, each named to the renderer by a one-time token (`workspaces.ts` in the main process). `settings.json` keeps `recentWorkspaces` (folder and ID, ten at most), recorded when a workspace answers its first ping; switching to the default workspace removes `workspaceDir` instead of writing the profile path.
  - Tests: 10 integration tests on backups (a round trip while the workspace is in use that compares every row of `blocks`, `block_links`, `assets` and `meta`, asset bytes, search and WAL mode; names within one minute; a new ID when known; missing and damaged assets left out; then refusals: not a backup, another format, a newer version, a damaged manifest, a changed or damaged database, a damaged asset, a missing file, unsafe and duplicate paths, a database that is not SQLite, from a newer schema or with another workspace ID, a folder that is not empty, each leaving the folder as found); 1 more archive test (a new workspace ID); 2 E2E tests (back up with an unsaved edit, restore, kept apart, switch, back to the default from the workspace menu, settings; a folder that is not a backup).

---

## P9 — Password lock

Goal: on a shared computer, nobody can read the notes without the password, whether through the app, the database file or a backup (§4.3).

### Tasks

- [x] **P9.1 Keys.** Data key; scrypt or Argon2id wrapping key with stored salt and parameters; wrapped data key; recovery key wrapping the same data key. Unit tests for wrap, unwrap, wrong password, changed parameters.
- [x] **P9.2 Turn on, change, turn off.** Encrypt the database (`rekey`) and assets with progress and verification before anything is removed; change password by re-wrapping; turn off with password and warning; recovery key shown once and confirmed.
- [x] **P9.3 Password screen and locking.** Password screen at start with the list of known workspaces; automatic lock after idle time, on sleep and session lock, and Ctrl+L; locking flushes saves, closes the database, drops the key and clears renderer state; unlocking restores tabs; growing delay after wrong passwords.
- [x] **P9.4 Encrypted assets and backups.** Asset files encrypted with AES-256-GCM and keyed-hash names; the asset protocol decrypts while serving; backups of a locked workspace stay encrypted. Exports (MyNote archives) are deliberately not encrypted; Export everything warns first (see Evidence).

### Done when

- With the lock on, the database file, asset files and backups are unreadable without the password (checked by opening them with a plain SQLite build and by searching the bytes for known text).
- Changing the password is instant and the old password no longer opens the workspace; the recovery key opens it.
- Locking during typing loses nothing; after locking, no note text remains in renderer memory snapshots taken by the test.
- Turning the lock off restores a plain workspace identical in content.

### Evidence

- **P9** (2026-12-09): design in ARCHITECTURE.md §4.3 "As built (P9)".
  - Keys (`packages/store/src/keys.ts`): scrypt from Node's `crypto` (no dependency; Argon2id would need a native module), N = 2^17, r = 8, p = 1; AES-256-GCM wrapping; HKDF-derived database, asset and recovery-file keys; the recovery key alphabet without look-alikes. Encrypted asset files and their keyed names in the same module.
  - Turning on and off, change password, new recovery key, settling an interrupted change and sweeping stale files: `packages/store/src/password-lock.ts`. The worker starts locked when the folder's database is encrypted and answers only the lock operations until unlocked; the main process (`src/main/lock.ts`) keeps the wrong-password delay, locks on idle, sleep and screen lock, and passes progress to the window.
  - Renderer: the password screen (`shell/lock/LockScreen.tsx`) with the workspace picker, the recovery key and a new password; Settings (`dialogs/settings/`) with Appearance (theme) and Password lock (turn on in three steps with progress, idle time, lock on sleep, Lock now, change password, new recovery key, turn off with a warning); Settings in the sidebar foot and the workspace menu (with Lock now), Ctrl+, and Ctrl+L. An encrypted backup made with another key asks for its password when restored (`BackupPassword.tsx`).
  - Exports: an archive exists to be read elsewhere, so it is not encrypted. With the lock on, Export everything warns that the file will be readable without the password and points to Back up now, which stays encrypted. This narrows the task's "backups and exports stay encrypted" to backups.
  - Idle time is the computer's idle time (`powerMonitor.getSystemIdleTime`), so typing in another app keeps MyNote unlocked; the Settings text says "When the computer has not been used for this long". Test builds can set `MYNOTE_E2E_IDLE_LOCK_MS`, which measures input in the window instead.
  - Done-when checks: with the lock on, a plain SQLite connection gets "file is not a database", and no file in the workspace or a backup contains a known note text (UTF-8, UTF-16) or a file's content (integration and E2E); changing the password leaves the database file byte-identical, the old password is refused and the recovery key opens it (integration and E2E); locking right after typing keeps every character, and a heap snapshot of the window after locking holds no note text (E2E); turning off gives back the same rows in `blocks`, `assets`, `block_links` and `meta` and plain files (integration).
  - Tests: 9 unit tests on keys (Unicode forms, wrong password, changed N, r, salt or bytes, the two wrappings apart, nothing secret in the key file, damaged and newer key files, scrypt bounds, recovery key format, asset encryption against another key, hash or byte); 6 unit tests on the delay, the bridge schemas, typing a recovery key and the strength hint; 10 integration tests (turn on, wrong password and recovery key, new files and deduplication, a damaged encrypted file, change password, new recovery key, turn off, three interrupted changes, an encrypted backup restored with the password and refused without or with the wrong keys); 4 E2E tests (turn on, Ctrl+L while typing, heap snapshot, unlock; the password screen at start, the growing wait, the recovery key and a new password across restarts; an image pasted while locked shows after unlocking, backup and restore keep the key file; idle and screen lock, turning off).
  - Not done: Windows Hello (optional, §4.3). Real sleep and Windows+L are simulated through `powerMonitor` events in tests; check them by hand in P10.

---

## P10 — Release validation

Goal: a packaged app ready for daily use on a copy of real data.

### Tasks

- [ ] **P10.1** All acceptance scenarios A01–A19 (§3.6): automated results plus the manual Windows checklist (real clipboard from Notion, Excel and Word; Telex/VNI; mouse drag and drop; deep links from outside the app).
- [ ] **P10.2** Performance budgets (§12.2) on the synthetic fixtures, recorded with hardware, startup, page-open and typing timings and memory.
- [x] **P10.3** Offline operation, failed saves, interrupted import, backup restore and reopening after forced termination: no acknowledged save lost.
- [ ] **P10.4** Windows installer: protocol registration, license notices (BlockNote MPL-2.0 and others) generated from the dependency tree, reopening the packaged app. The license check passes on the final dependency tree.
- [x] **P10.5** README: install, workspace location, backup and restore, import limits, how to read the data without the app.
- [ ] **P10.6 Low disk space.** Today a full disk loses no stored data (saves retry and roll back, imports are one transaction, a backup without `backup.json` is refused), but the person is not told why, and on a full disk the recovery file (same drive) can fail too, leaving unsaved edits only in memory. Add:
  - **Name the cause.** `SQLITE_FULL` and `ENOSPC` from the worker, asset writes, recovery files, imports, backups and archives map to one `disk-full` error; the save status, import and backup dialogs say "The disk is full" and how much room is needed, instead of a generic failure.
  - **Check before big writes.** Imports, backups, restores and exports estimate the room they need (source size, database and assets size) and refuse to start with a clear message when the target drive has less, plus a margin.
  - **Low-space warning.** When the workspace drive falls under a threshold (for example 1 GB, checked at open and every few minutes), a notice says so before saves start failing.
  - **Keep unsaved edits safe.** If saving and the recovery file both fail for lack of space, closing the window warns that the edits are not stored yet and offers to keep the window open or save the recovery file elsewhere; nothing typed is dropped silently.
  - **Tests.** A test-only switch (ignored when packaged, like `MYNOTE_E2E_FAIL_SAVES`) makes writes fail with `SQLITE_FULL` / `ENOSPC`: saves show the disk-full status and resume after it clears, an import or backup refused for space leaves everything as found, and closing with unsaved edits warns.

### Done when

- Every check above passes on a copied test workspace.

### Evidence

- **P10** (2026-12-09), on a 12th Gen Intel Core i5-1240P laptop with 8 GB RAM, Windows 11.
  - **P10.1 Acceptance scenarios, automated.** A01–A04 (`editing.spec.ts`, `saving.spec.ts`), A05–A09, A11, A15 (`editing.spec.ts`), A10 (`media.spec.ts`), A12 (`databases.spec.ts`), A13 (`pages.spec.ts`, `peek.spec.ts`), A16 (new, `release.spec.ts`: a Notion paste of 400 paragraphs, a toggle missing a child, an image address and a database reference reports exactly those three problems; a screenshot pasted after it is stored in the workspace; everything is back after a reload and after killing the process tree), A18 (`tabs.spec.ts`), A19 (`password-lock.spec.ts`). A14 and A17 are manual.
  - **P10.1 Manual checklist** written: [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md) (installer and deep links from outside the app, Notion/Excel/Word/browser clipboard, Telex and VNI, mouse drags, real sleep and Windows+L, a visible-window pass in both themes and two scalings, the real web, performance and data safety on real notes). **Not run yet**: it needs a person at the computer.
  - **P10.2 Budgets.** Store (`pnpm bench`, plain and encrypted, median / p95): apply one block 1.05 / 1.99 ms (≤ 5); load a 2,000-block page with the tree 7.6 / 8.8 ms (≤ 50); list 1,001 pages 2.6 / 3.3 ms (≤ 20); 1,000-record view 2.6 / 3.4 ms (≤ 30); search over 103,011 blocks, nine queries, worst p95 8.9 ms (≤ 50). In the app (`pnpm bench:e2e`, new measurements in `perf.spec.ts`): cold start to an editable page on the synthetic fixture 0.8–1.1 s (≤ 2 s); typing on the 10,000-block page, key to next frame median 37 ms, p95 58–64 ms, no long task over 51 ms (≤ 100 ms / 200 ms); memory with a 2,000-block page open about 570 MB working set in all (renderer 200–220 MB, GPU 165 MB, main 145 MB, network service 51 MB). **Over budget: opening a 2,000-block page**, first paint 350–640 ms (≤ 300 ms). Of that, loading from the worker takes about 84 ms and building the editor's blocks 12 ms; the rest is BlockNote creating the editor and rendering all 2,000 blocks before the first frame (first paint and every block rendered are the same moment). Meeting it needs virtualized or progressive rendering, recorded as an open question (ARCHITECTURE.md §15 item 11).
  - **Hidden windows and frame timing.** The first runs gave typing p95 of 115–490 ms with no long task. Long-animation-frame entries showed frames of 400–940 ms with no script and no blocking time: the off-screen test window gets no steady vsync from Windows, so frames waited. With `--disable-gpu-vsync --disable-frame-rate-limit` the stalls are gone (tried before that: turning off native window occlusion, which only reduced them, and `--disable-gpu`, which made them worse). The perf tests launch with those switches; a visible window can be up to one frame slower, which the manual checklist covers.
  - **P10.3 Data safety.** No request while opening and editing (`smoke.spec.ts`; every remote request is refused by `url-policy.ts`); a save that keeps failing goes to a recovery file offered at the next start, closing right after typing and killing after Saved lose nothing (`saving.spec.ts`); backup and restore (`backup.spec.ts`, integration); new in `release.spec.ts`: killing the app during a 600-file Markdown import leaves a workspace that passes `checkWorkspace` and holds all of the import or none of it (both outcomes seen: killed after 0.3 s, none; after 25 s, all), and the app starts on it; a crash after a large paste (A16).
  - **P10.4 Installer.** `pnpm package:win` builds `MyNote Setup 0.0.0.exe` (per user, folder choice, `mynote://` registered by the installer). License notices: a Vite plugin (`apps/desktop/third-party-notices.ts`) lists the npm packages each bundle contains and writes `THIRD-PARTY-NOTICES.txt` with every license text (63 packages: 56 MIT, 3 MPL-2.0 for BlockNote, Apache-2.0, BSD-2-Clause, 0BSD, CC0-1.0) and the driver with SQLite3 Multiple Ciphers (MIT) and SQLite (public domain); two packages ship no license file (drizzle-orm, Apache-2.0; react-remove-scroll-bar, MIT), so their section names the author and the license text's address. The packaged tests check the notices next to Electron's and Chromium's, and that the packaged app reopens its workspace with what was typed. `pnpm check:licenses` passes. **Not checked yet**: running the installer, the protocol registration and uninstalling (checklist §1).
  - **P10.5** README rewritten: install, where notes live, backup and restore, the password lock, import limits (from the code's constants), and reading the data without MyNote with two SQL queries checked against a workspace (including sort keys `a0` and `a0V`).
  - **Tests** (2026-12-09): `pnpm check` passes; unit 279 (5 new on the notices); integration 158; packaged 3 (2 new). E2E without A10 (the user's rule): 55 passed, 7 failed. The 7 are every test that uses the system clipboard (A05, A06/A07, A08, A13, cut and paste of a page block, Copy link to block, duplicating a database); the Windows clipboard was refusing every program at the time (`OpenClipboard` failed for an STA PowerShell too), the known trap in CLAUDE.md. They passed in the P9 run and nothing here touches the clipboard; **to rerun** once the clipboard works.

---

## P11 — Notion parity

Goal: the user's whole Notion workspace ("Life") imports into MyNote and reads and edits as well as it does in Notion: no read-only boxes for block types the user uses, and side-by-side layouts kept. This comes before the Journal and everything after it.

What the trial imports showed (2026-12-09): dividers, code blocks, block and inline equations, callouts and tables of contents arrive as read-only fallback boxes, and columns are flattened into one list (two images side by side end up stacked). In the user's IT page alone there are 56 dividers, about 60 code blocks, 123 toggles, about 66 images and 6 link previews; the journal uses heading-4 toggle headings with dividers inside. Pasting from Notion also turns bookmarks, embeds and YouTube videos into boxes, though MyNote has blocks for them.

BlockNote 0.57 already ships a code block, a divider and a quote; MyNote's schema leaves them out today. Equations, callouts and columns are not in BlockNote's free packages (`@blocknote/xl-multi-column` is GPL or paid, and stays forbidden), so they are built here.

### Tasks

- [x] **P11.1 Measure first.** Import the user's full "Life" export into a separate workspace and count the fallback boxes by Notion type (`SELECT json_extract(props, '$.sourceType'), count(*) FROM blocks WHERE type = 'fallback' AND deleted_at IS NULL GROUP BY 1`). The counts order the tasks below and may add new ones; record them in Evidence.
- [x] **P11.2 Divider.** Registry entry (model and editor halves, BlockNote's divider), `---` and the slash menu, copy and paste, Markdown in and out, the Notion export (`hr`) and paste (`divider`) importers.
- [x] **P11.3 Code block.** BlockNote's code block with the language kept from Notion and Markdown; monospace, Tab inside the block, a copy button; syntax colouring if it stays offline and license-clean. Then, as Notion does: a language picker with search, the last language for new blocks, ``` without a space, Tab and Shift+Tab over selected lines, Ctrl+A, ArrowDown out of the last block, and code pasted from Markdown, web pages, chat apps and VS Code as code blocks. "Wrap" per block (on by default, as in Notion). Captions and Mermaid previews are not wanted for now.
- [x] **P11.4 Quote and callout.** Quote from BlockNote; callout as a custom block with an emoji icon and a colour, holding children like Notion's.
- [x] **P11.5 Equations.** Block equations and inline equations rendered offline (KaTeX or similar, MIT), edited as LaTeX source, searchable by their source text, from the Notion export, paste and Markdown (`$…$`, `$$…$$`).
- [x] **P11.6 Column layouts: show and keep.** `columnList` and `column` block types with width ratios and containment rules; columns drawn side by side in the editor while typing, block IDs, saving, undo, block selection and drag handles keep working inside them; the Notion export (`div.column-list`, `data-notion-column-ratio`) and paste build them instead of flattening; archives and backups keep them, Markdown flattens them.
- [x] **P11.7 Column layouts: create and change.** Drag a block to the side of another to make columns, resize columns, remove a column (its blocks stay), move between columns with the keyboard, autoscroll while dragging.
- [x] **P11.8 Selecting blocks with the mouse.** Block selection as the user works in Notion. Today MyNote selects blocks only from the keyboard (Escape, Shift+arrows, Ctrl+A), as one run of siblings; clicking the handle opens its menu without selecting, and Move to takes one block. Sources: Notion's keyboard shortcuts page (Shift+click, Alt+Shift+click, Delete, Ctrl+D, Ctrl+/, Enter, Ctrl+Shift+arrows) and the user's own use (the margin drag and Shift while dragging, which Notion does not document); check the edge cases below against Notion while building.
  - **Handle click.** Clicking a block's handle (⋮⋮) selects that block in block mode, with the blue selection highlight, and opens its menu; closing the menu (Escape, a click outside) leaves it selected, so Delete or Backspace then removes it. On a block that is already part of a selection, the click keeps the whole selection and the menu acts on all of it.
  - **Drag a box from empty space.** Pressing where there is no text (the margins either side of the text column, below the last block, the gap beside a short block) and dragging draws a translucent box; every block the box overlaps is selected, updated while the mouse moves (blocks the box leaves are unselected again), and the view scrolls when the mouse nears its top or bottom edge. Releasing keeps the selection; a press and release without moving clears it. Pressing on text still starts a text selection, and pressing inside a database view, an image or other island does nothing new. Which blocks count: the deepest block whose own line (not its children) the box touches; when the box touches a parent's line, the parent is selected and carries its children (a block and its descendant are never both selected). Blocks in different columns can be selected together; the column and column list themselves are never selected this way.
  - **Shift while dragging.** With Shift held from the press, blocks the box overlaps flip against the selection as it was when the drag started: selected ones are unselected, unselected ones are selected, recomputed as the box changes, so moving back restores them.
  - **Clicks.** Shift+click on a block in block mode extends from the selection's first block to it (the blocks in between, in document order); Alt+Shift+click adds or removes one block (Cmd+Shift+click on Mac in Notion). A plain click in text returns to editing, as today.
  - **One action for the whole selection.** The selection becomes a set of blocks in document order that may skip blocks and sit under different parents. Every block action applies to all of them as one undo step: the handle menu of any selected block (Turn into, Colour, Duplicate, Delete, Move to, Unwrap columns where it applies), Ctrl+/ to open that menu from the keyboard, Delete/Backspace, Ctrl+D (each copy after its original), Ctrl+C/X/V (in document order), Tab/Shift+Tab and Ctrl+Shift+arrows (each block where it can go), and dragging any selected block's handle (all of them gathered at the drop point in document order, beside a block for columns included). Turn into skips blocks that cannot take the type; Move to sends every block, pages included, to the chosen page in one worker call.
  - **Tests.** The selection model and set commands (unit), and E2E for each item above: handle click then Delete, the box from both margins and below the last block, nested and column blocks, Shift-drag flipping and restoring, Shift+click and Alt+Shift+click, every menu action, drag and Move to on a skipped-block selection, one undo step each, and the box never starting inside a database view.
- [x] **P11.9 Images as Notion shows them.** Today an image always fills the text column and always shows a caption line ("Add a caption" when empty), and the caption is edited in a popover.
  - **Resize.** Hovering an image shows a thin bar on its right edge; over the bar the cursor becomes a resize cursor, and dragging it sets the image's width live (height follows the aspect ratio), from a minimum of about 40 px up to the width of the text column or column it sits in. The width is a new `width` prop on the image (pixels, stored only when set; the model and store validate it, the codec and archives keep it), so it survives a reload, a copy and paste, an archive and a backup. One drag is one undo step. A narrowed image keeps its place at the left of the column; a column made narrower than the image shrinks it to fit without changing the stored width. The bar starts no box selection and no block drag (`data-no-box-select`), and pressing it does not select the block.
  - **Caption only when wanted.** An image without a caption shows no caption line. Hovering the image shows a small caption button on it (top right, beside any existing image controls); clicking it adds the caption line under the image with the caret in it. Typing edits the caption in place on that line (Enter or a click elsewhere finishes; Escape gives back what was there). Finished empty, the line goes away again. An image that has a caption always shows it, and clicking the caption edits it. The line has to take keys although media blocks are selectable (ProseMirror handles keys inside them, see CLAUDE.md): it is marked as an input island that ProseMirror and the block selection ignore; if that proves unworkable, the existing popover opens anchored to the line instead.
  - **Imports.** The Notion export (`<img>` width in its `style`) and Notion paste (`format.block_width`) set the width; Markdown ignores it.
  - **Tests.** Width rules and codec (unit), the width through an archive round trip (integration), and E2E: dragging the bar narrows and widens the image within its limits, undo, reload, inside a column, the cursor over the bar, no box from the bar; no caption line without a caption, the hover button adding one, typing, Escape, finishing empty removing the line, reload; Notion paste and export with a width.
- [x] **P11.10 Equations as Notion edits them.** Block and inline equations both.
  - **Inline equations imported as code.** Imports made before P11.5 turned Notion's inline equations into inline code, which shows raw TeX (for example `\|\mathbf{u}\|` in the user's vector notes; about 40 in the workspace). They cannot be told apart from real code by what is stored (`wp_{site_id}_options` is code), so the repair reads the user's Notion export again: blocks keep Notion's IDs, and a code run whose block's export HTML has an inline equation with the same text becomes an inline equation. Offered as a one-time "Repair equations from a Notion export" in the import dialog, reporting what it changed; nothing else is touched, and it is one transaction.
  - **`$$` around existing text.** Typing `$$` before some text and then `$$` after it makes an inline equation of what lies between, as Notion does, also when that text is inline code (the code mark is dropped; the source is its plain text) or carries other marks. Today the shortcut refuses when the caret is in code text, so the user's imported equations cannot be fixed this way. Still refused inside a code block and inside another equation; Ctrl+Z gives back the typed `$$…$$`.
  - **Clicks land where the mouse is.** Clicking inside an open source (block or inline) puts the caret at the clicked character; today it lands somewhere else. Find the cause first (the popup's position against the source's real place, BlockNote's own click handling, or the preview under it) and record it in Evidence.
  - **Opening selects all.** Opening a source by clicking the equation (or Enter on a selected block equation) selects the whole source, as Notion does, so typing or pasting replaces it at once; a second click inside places the caret. A new empty equation opens with the caret, as today.
  - **Colours in the source.** TeX in the source is coloured as in Notion: commands (`\mathbf`, `\cdot`, `\theta`), braces and brackets, numbers, `&` and `\\`, and `%` comments each in their own colour, in both themes, drawn as ProseMirror decorations on the source (no change to what is stored or copied).
  - **Tests.** The `$$` matching over marks and the TeX tokenizer (unit), the repair against a fixture export with an equation and a look-alike code run (integration), and E2E: `$$` typed around plain and code text, refused in a code block, undo; a click at a given character in a block and an inline source puts the caret there; opening selects everything and a paste replaces it; coloured spans for each token kind.
- [x] **P11.11 Link mentions as Notion shows them.** The user turns almost every pasted link into a mention in Notion, and almost never uses Embed or Bookmark. MyNote already has a web mention (P6), but it shows only the title with the thumbnail squeezed in as an icon, its tooltip is the browser's, its paste menu starts on Dismiss and takes no keys, a Notion paste turns mentions back into plain links, and every link imported from Notion is a plain URL.
  - **Look.** A web mention reads as in Notion: the site's icon (YouTube's for a video, the site's own favicon for anything else, a generic link icon when there is none), then the author or channel in grey, then the title in the text colour with a thin underline; for example "▶ Người Thành Công **GTA: …**". Over it the cursor is the pointing hand. It wraps like text, never breaks inside the icon, and is selected, copied, cut, deleted and undone as one character, as today. A click opens the link in the default browser (http and https only), as today.
  - **Hover card.** Resting the mouse on a mention for about half a second opens a card under it, as Notion's does, drawn only from what is stored (nothing is fetched to show it): for a video, the stored thumbnail at 16:9 with the title, channel and a play mark, as MyNote's embed looks; for any other page, the bookmark's look (title, two lines of description, the address with its icon, the thumbnail on the right). Clicking the card opens the link; it closes when the mouse leaves both the mention and the card, on Escape, a scroll or a key. A small ↻ in the card fetches the preview again on request (for mentions made without one, see below). No card while dragging blocks, during a box selection, or while the mention is being typed over.
  - **What is stored.** The web mention gains `iconAssetId` and `description` (both optional, validated by the model and store, kept by the codec, copy and paste, archives, backups and the Markdown export, which writes `[title](url)`). The preview fetcher reads the page's icon (`<link rel="icon">`/`apple-touch-icon`, else `/favicon.ico`; YouTube's from the oEmbed page's host) under the same rules as thumbnails (size and type limits, no private addresses), and stores it as an asset, so a site's icon is one file however many mentions use it.
  - **Paste.** Pasting a lone link shows the menu "Paste as" with **Mention** already highlighted, then **Embed video** (YouTube only), **Bookmark** and **URL**, in Notion's order. Enter applies the highlighted item, ↑/↓ move, Escape or a click elsewhere keeps the link as a URL, and typing anything else keeps the URL and types the key. While the preview loads the link stays and shows a faint spinner beside it; the menu does not block typing elsewhere. When the preview fails, the link stays a URL and a notice says why (as today). "Dismiss" becomes **URL**. Pasting from Notion builds web mentions straight from Notion's link-mention records (`lm`: address, title, and its author and description where Notion gives them), with no fetch; their icon and thumbnail arrive with ↻ or the conversion below.
  - **Existing links: how they become mentions.** What the export can tell: of the user's 1,762 links to the web, 1,448 (538 of them YouTube) have the address as their text and 311 have words of their own (ordinary links such as "Thế Giới Di Động"). Notion's HTML export writes a link mention exactly like a pasted URL (`<a href="X">X</a>`, no class or attribute), and so does its Markdown, so no import can know which ones were mentions; Notion's API could, but MyNote never uses an account or the network for that. So the rule is the user's habit: a link whose text is exactly its address is offered as a mention, a link with words of its own stays a link. **Turn links into mentions** works at two scopes: on the open page (page menu; through the editor, one undo step) and on the whole workspace (Import menu; in the worker, one transaction per page, with a backup offered first, since it cannot be undone from a page). It first counts ("N links on M pages; previews are fetched from the internet") and asks; then the main process fetches previews (4 at a time, slower per host, YouTube by oEmbed), shows progress with Cancel, and writes each page as its previews arrive, so a cancel or a closed window keeps what is done. Links whose preview fails stay URLs and are listed in the report with the reason; running it again touches only the links still bare, so it can be repeated later. Left alone: links inside code, equations, table cells and captions, `mynote://` and Notion links (already mentions of pages), and links whose text has been edited. A preview cache by address keeps the same video linked on several pages to one fetch.
  - **Block handle.** Over a block's handle (⋮⋮) the cursor is the open hand (`grab`), and while a block is being dragged it is the closed hand (`grabbing`) everywhere, until the drop or Escape.
  - **Tests.** The mention schema with the new props, the codec and Markdown output, the menu's key handling, which links the conversion picks (text equals address, the left-alone cases), and the Notion `lm` record (unit); the icon fetch rules against a local server, and the workspace conversion with a fake fetcher (converted, failed, cancelled halfway, a second run touching nothing) keeping the workspace check clean (integration); and E2E against the fake web server: paste then Enter makes a mention with icon, channel and title, ↓ Enter a bookmark, Escape and typing keep a URL, a failed preview keeps the URL; the hover card after the delay and gone on leave, opening the link from the card; ↻; Notion paste of a link mention; Turn links into mentions on a page with undo, and on the workspace with its report; the pointer cursor over a mention, grab over the handle and grabbing while dragging.
- [ ] **P11.12 The rest of the user's data.** Whatever P11.1 finds beyond the above, for example: heading 4 (Notion's toggle headings use it), table of contents, synced blocks, link previews, image page icons; bookmarks, embeds and YouTube videos in a Notion paste mapped to MyNote's existing blocks.
- [ ] **P11.13 Upgrade imported boxes.** A one-time conversion, at open, of fallback boxes already in a workspace into the new block types (their source record is kept for this), so nothing needs importing again. Done for divider, code, quote (version 1), callout (version 2) and block equations (version 3); each later type raises `FALLBACK_UPGRADE_VERSION` and adds its rule. Columns have no rule: the 20 pages imported flattened never kept their column structure, so they get columns by importing them again.

### Done when

- The user's full "Life" export imports with no fallback box of a type the user uses (the P11.1 count is zero, or each remaining type is listed and accepted by the user).
- Pages with columns look like they do in Notion, including two images on one row and several blocks stacked in a column.
- Every new block type passes copy and paste (in MyNote and from Notion), undo, search, an archive round trip, backup and restore, and the Markdown importer.
- Blocks can be selected by clicking a handle, by dragging a box from empty space (Shift flips what it covers), and with Shift+click and Alt+Shift+click; every block action applies to the whole selection, skipped blocks included, as one undo step.
- `pnpm check` and all three test layers pass.

### Evidence

- **P11.1 Counts** (2026-12-09), from the user's full "Life" export imported into their own workspace: 277 pages, 48 databases, 378 records, 50,641 blocks, 2,128 files. Fallback boxes by Notion type: divider 4,455; code 3,985; quote 355; equation 352; callout 90 (9,237 in all). Report issues: columns flattened on 20 pages; 29 images and 2 files missing from the export (kept as links); 3 links to pages outside the export; 10 figure blocks of an unknown kind as plain text; image page icons dropped. Nothing else beyond the planned tasks, so P11.12 keeps image icons, unknown figures and Notion paste of bookmarks/embeds.
- **A crash the import surfaced** (2026-12-09): the IT page blanked the whole window. Text that is both bold and inline code (Notion allows it) cannot be built by the editor, whose code mark excludes every other mark. Decoding now drops the extra styles (a link wins over code), and an error boundary turns any page that cannot be built into a notice.
- **P11.2–P11.3, quote of P11.4** (2026-12-09): `divider`, `quote` and `codeBlock` are stored types using BlockNote's blocks; the Notion export (`hr`, `blockquote`, `pre` with `data-notion-code-syntax`), Notion paste (`divider`, `quote`, `code` with its language) and Markdown (`---`, `>`, fences) build them instead of boxes. `---` leaves the caret on a new line below the divider (one undo step); Tab under a divider, code block, image or table no longer nests (the store refused it and saving failed, images included, before this). Code: Shiki highlighting from `@blocknote/code-block` (bundled, offline), the language picker, Notion names opened under the editor's ids, a Copy button written through the main process, Notion-like colours in both themes. Tests: codec round trips and Markdown output (unit), Notion paste of all three (unit), the export fixture and Markdown sample mapped to the new types (unit), archive round trip with code searchable (integration), typing shortcuts, Tab, reload, undo, the language picker and Copy (E2E, `notion-blocks.spec.ts`). Existing boxes in a workspace are converted in P11.13.
- **P11.13 for divider, code and quote; `---` before text** (2026-12-09): boxes stored before these types existed did not show as them (only new ones did). `upgradeFallbackBlocks` runs at open, once per upgrade version: on a copy of the user's workspace it turned 4,512 dividers, 3,985 code blocks and 355 quotes into their types in 1.3 s, with the workspace check clean. Opening the IT page then failed ("Language powershell is not supported"): BlockNote's code block throws on a language outside its picker, which held only 48 of Shiki's grammars. The picker now holds 85 languages (Notion's list as far as Shiki has it; all 28 names in the user's workspace), grammars load on demand, and any other name opens as plain text; 90 callouts and 352 equations stay boxes until their tasks.
- **P11.3 Wrap code** (2026-12-09): the user's export marks all 3,985 code blocks `code-wrap` with none set by hand, so Notion's default is wrap on; MyNote already wrapped every block (ProseMirror's inline content is `pre-wrap`), so on stays the default and "Wrap" beside Copy turns it off per block (`wrap: false`, lines scroll). The export maps a `<pre>` without `code-wrap` to off, Notion paste reads `format.code_wrap === false`; blocks already in the workspace stay wrapped, as in Notion. Tests: codec (stored only when off), Notion export and paste (unit), toggle, overflow, undo, reload (E2E).
- **P11.3 code blocks as Notion edits them** (2026-12-09): BlockNote's language `<select>` read as a fixed label and had no search; it is replaced by a picker at the top left of the hovered block with a search box (a few letters pick the language), recent languages first, and new blocks start in the last language picked. ``` makes a code block without a space; Tab/Shift+Tab move every selected line; Ctrl+A selects the code; ArrowDown on the last line of the page's last block opens a line below. Paste: a fence naming an alias (```js) crashed the page as the IT page did (BlockNote stored "js", then threw), so fences are rewritten to editor ids and a guard moves any code block to a known language in the same transaction; GitHub's bare `<pre>` and chat apps' `<pre>` with a header and Copy button were pasted as paragraphs and now make one code block each; VS Code code with `<` lost text (BlockNote did not escape it); a Markdown file copied from VS Code is read as Markdown. Tests: language search and fence rewriting (unit), the shortcuts, keys, picker, last language, reload, and pastes from Markdown, a chat app, GitHub, VS Code and inside a code block (E2E, `code-blocks.spec.ts`). Typing `---` at the start of a line with text replaced the line (BlockNote's shortcut); MyNote's own shortcut now puts the divider above and keeps the text, and undo gives back `---`. Tests: Notion export, paste and Markdown boxes, children moved out of a code box, the upgrade at reopen, once only (integration, `upgrades.test.ts`); `---` before text, undo and reload (E2E).
- **P11.4 callout, and P11.13 for it** (2026-12-09): all 90 callouts in the user's workspace were boxes (all 💡 on `gray_background`, 65 holding blocks). `callout` is a stored text type with an emoji `icon` (stored only when not 💡, `''` for none) and the text block's colours, drawn with BlockNote's frame (`renderFrame`): the icon and the box sit around the text and the children, which line up with the text inside the box instead of BlockNote's nesting indent. BlockNote paints a coloured block's container as well, which drew a second, square band behind the rounded box; the callout clears it. The icon opens the page icon grid (moved to `ui/icon-picker`); picking gives the focus back to the editor (redo did nothing before). Enter starts a block inside, Enter on an empty last one leaves, Backspace at the start turns it into a paragraph keeping its blocks; slash item after Quote, Turn into Quote and Callout. Imports: the Notion export (rich first paragraph, icon, `…_background` colour; image icons become 💡), Notion paste (`page_icon`, `block_color`) and GitHub alerts (icon and colour per kind) build callouts; stored boxes become callouts at open (upgrade version 2, children kept inside). Tests: codec, icon rules and Markdown (unit), Notion paste, export and Markdown alerts (unit), the upgrade from version 1 with all three sources (integration), slash menu, Enter in and out, icon and undo/redo, colour, reload, Turn into, Backspace, Notion paste and the upgrade at launch (E2E, `callouts.spec.ts`).
- **P11.5 equations, and P11.13 for them** (2026-12-09): the user's workspace held 352 block equations as boxes (TeX kept, multi-line, up to 370 characters) and about 40 inline equations imported as inline code (5,398 code runs in all; some LaTeX-looking ones are not math, e.g. `wp_{site_id}_options`, so they are not converted: Ctrl+Shift+E turns a selection into an equation). BlockNote 0.57 already draws a source popup over a preview for blocks and inline content that declare `hasPreview`, so `equation` (a plain-content block) and `inlineEquation` (plain inline content) only add KaTeX 0.19.1 (MIT, its fonts bundled; CSP already allows `font-src 'self'`). Found while testing: a Shift+Enter line turned into a space at the next key until the block was marked `code` (ProseMirror collapsed whitespace when reading typed text back); Escape in a popup also selected the block (the block selection's capture listener ran first). Imports: the Notion export (`figure.equation`, inline `data-notion-inline-equation`), Notion paste (`equation` records, the `e` annotation) and Markdown (`$$`, `$` with prices left alone) build equations; equation boxes become block equations at open (upgrade version 3). Tests: codecs, inline schema, search text and Markdown (unit, `equations.test.ts`), the three importers and the price rules (unit), the upgrade from version 2 with search (integration), the slash menu, popup, Shift+Enter, error, Escape, undo/redo and reload, `$$…$$`, Ctrl+Shift+E, a plain paste into a source, and the upgrade at launch (E2E, `equations.spec.ts`).
- **P11.6–P11.7 columns** (2026-12-09): 20 pages of the user's export had column layouts, flattened into one list (two images side by side ended up stacked). BlockNote 0.57 already has layout blocks (`layoutOnly`, `placeable: 'namedOnly'`, `children.allow`/`min`), which a column list and its columns need: the list dissolves when one column is left and a column goes away with its last block, so `columnList` and `column` are MyNote's own specs on that support, not `@blocknote/xl-multi-column`. The registry adds `canContain: 'columns'`, `onlyIn` and `refusesChildren`; a column's `width` is its share of the row (stored only when not 1). Pages may sit in columns, as in Notion: the misplaced-page walk now goes through layout blocks. Making and changing: slash items 2–5 columns; dragging a block to the left or right edge of another (BlockNote's drop cursor draws upright through its `computeDropPosition` hook; the drop is MyNote's `handleDrop`, ordered before BlockNote's); a resize handle in the gap (it had to sit above BlockNote's side menu, which opens in the same gap and took the click); Ctrl+Shift+←/→ in block mode; Unwrap columns in a block's handle menu (BlockNote gives the list no handle of its own). Found while testing: Ctrl+Shift+↑ at a column's edge and Shift+Tab inside one would have put a block directly in a column list (now out of the whole list, and nothing); block selection would have stopped on the bare column, which cannot be copied or pasted anywhere (arrows pass through, Shift+↑ selects the list, a column copied alone pastes as its blocks); each column's trailing click area added 30 px under the row. Imports: the Notion export (`div.column-list`, `data-notion-column-ratio`) and Notion paste (`column_list`, `format.column_ratio`) build columns; fewer than two columns with content import as plain blocks with `columns-flattened`. Not built: a command that removes one column and keeps its blocks in place (moving or deleting its blocks removes it, Unwrap columns undoes the whole layout); autoscroll while dragging is Chromium's own and, as in P4, not testable in hidden windows. Tests: containment, widths, codecs, Markdown and fragments (unit, `columns.test.ts`), block selection through columns (unit), Notion paste and export with widths and flattening (unit), store containment and the archive round trip keeping the fixture's columns (integration), and E2E (`columns.spec.ts`): slash menu, typing, undo/redo, side by side on one row, deleting down to one column, restart; drag beside on both sides and into a column, one undo step each, resizing, Ctrl+Shift+←/→, widths after a restart, Unwrap columns; Shift+↑ selecting the list, copy and paste with new IDs, Notion paste with widths, restart; the import E2E sees the fixture's two columns side by side.
- **P11.8 selecting blocks with the mouse** (2026-12-09): the selection is now a set of blocks (canonical: present, outermost, document order, columns replaced by their blocks), so it can skip blocks and span parents and columns; the keyboard still extends a run as before. A press on the handle selects its block and the click opens its menu; a selected block's handle keeps the selection and every menu item acts on all of it (Turn into skipping blocks without text, Colors as MyNote's own item because BlockNote's colours one block, Duplicate, Delete, Move to through a new store operation `moveBlocks` and bridge operation `blocks.moveMany`, one transaction, all or nothing). A box from empty space (`selection/box-selection.ts`, listening on the page's scroll area before ProseMirror) selects the blocks whose own line it touches, clipped to the scroll area, autoscrolling near its edges; Shift flips against the selection the drag started from; a click without moving clears the selection and puts the caret where it was pressed. Shift+click and Alt+Shift+click (also on the handle, with no menu) extend and toggle; Ctrl+/ opens the menu. Commands work per run of neighbouring siblings inside one transaction; Ctrl+D on runs without pages starts every copy inside one transaction, since ProseMirror's history merges only neighbouring changes. A drag of a selection that skips blocks lets BlockNote drag the handle's block and moves the whole group at the drop (above or below the block under the pointer, or into a column beside it). Found while testing: BlockNote portals its menus into the editor, so a press on a menu item ended the selection before the item ran, and Escape pressed before the menu opened went to the selection (keys now pass while a block menu is shown); the column resizer must not start a box (`data-no-box-select`). Tests: sets, ranges, toggling and flipping (unit), moving several blocks and refusing all on one bad move (integration), and E2E (`mouse-selection.spec.ts`): handle click then Delete and Backspace, boxes from both margins and below the blocks shrinking as the mouse returns, a text press not starting one, toggles and columns, Shift-drag flipping and restoring, Shift+click and Alt+Shift+click on text and handle, Delete, Ctrl+D, Tab, Ctrl+Shift+↑ and copy/paste on a skipped-block selection with one undo step each, Turn into, Ctrl+/ with Colors, Duplicate and Delete from the menu, dragging the group below a block and beside one, Move to with two blocks. Afterwards (2026-12-10, from the user's use): selected neighbours ran together into one band and a code block's own background hid the tint; the selection is now a tint drawn over each block, inset 2 px from its top and bottom (as Notion draws it). The box lagged behind the mouse: every move re-rendered the whole editor through React state, rebuilt blocks with BlockNote's `getBlock` for each parent and child lookup, and measured every block again. Now the selection is written straight to the DOM, the selection reads parents and children from an index of the ProseMirror document built once per change, block lines are measured once when the box starts, the box is redrawn once per frame with a transform, and the selection changes only when what the box covers does. Then (2026-12-10): the box still stuttered a little, so BlockNote's handle no longer follows the mouse during a drag (its listener hit-tested the page on every move), and the tint became boxes in a layer with strict containment instead of a style rule keyed by block IDs, which restyled the whole page on every change. Delete and Backspace now also work while the handle menu is open (it closes, the blocks go), and nothing stays selected after a delete (the next block used to be selected); neighbouring code blocks touched, and now have 4 px above and below. The wheel did nothing while blocks were dragged by their handle: BlockNote uses the browser's drag and drop, and on Windows the system's drag loop sends the page no wheel events. Blocks are now dragged with mouse events (`selection/block-drag.ts`): a faded copy, MyNote's own drop line (upright beside a block for columns), autoscroll near the edges, the wheel, Escape to cancel; BlockNote's drop cursor hook and MyNote's drop plugin are gone, and the existing drag tests (columns, groups, into a toggle) pass unchanged. Test: Escape cancels; holding a drag, the wheel scrolls 1,200 px and the block lands below a block that was off screen, one undo step.
- **P11.9 images** (2026-12-10): images have a `width` prop (whole CSS pixels, 40–4,000, stored only when set; files refuse one). Hovering an image shows a pill on its right edge with the resize cursor; dragging it changes the width on the frame live and stores it once on release (one undo step), within the minimum and the column's width; a narrower column shrinks the image and gives back its width when there is room again. The caption line shows only when there is a caption: the hover Caption button opens it with the caret in it, Enter or a click elsewhere keeps the text, Escape gives back what was there, and an empty caption removes the line. Editing in place inside a selectable block needed a new piece: ProseMirror handles keys, presses and clipboard events from anywhere inside one (a letter typed in the caption would have replaced the image), so `editor/island-events.ts` makes ProseMirror skip its own handling of events from input islands (`data-mynote-island`) while they still reach React; the resize bar is an island too, so pressing it neither selects the image nor starts a box. Found while testing: an inline ref callback on the caption input selected its text on every render, so each letter replaced the last (now focused once on mount); the hover toolbar's focus rule targeted the button instead of the toolbar. Imports: the Notion export reads the width from the `<img>` style (1,603 + 563 of the user's 2,167 images carry one). Not done: Notion paste, which turns images into placeholders (Notion puts only an address on the clipboard), so there is no image to size. Tests: width codec, limits and validation (unit), the export's width (unit), the width through an archive round trip (integration), and E2E (`images.spec.ts`): bar shown on hover with the resize cursor, dragging narrower, to the minimum and to the column's width, no box selection, one undo step each, kept after a restart; a narrower column shrinking the image and giving its width back; no caption line until added, typing (Backspace and letters stay in the caption), Escape, clearing by a click elsewhere, kept after restarts.
- **P11.10 equations** (2026-12-10): the user's raw `\|\mathbf{u}\|` was stored as inline code (`56cf7083…`), imported before inline equations existed, and the `$$` shortcut refused text in code. Now `$$` typed before existing text and then after it makes an inline equation whatever marks the text carries (still never in a code block or another equation; undo gives back the dollars). **Clicks in a source**: BlockNote draws an open source below its equation, outside the equation's box, and ProseMirror 1.44 always places the caret itself on a press (`preventDefault`, then `posAtCoords`), reading a point outside a block's box as after the block, so every click went to the end of the source. A press inside an open source is now left to the browser and ProseMirror reads the caret back (`handleDOMEvents.mousedown` in `equation-input.ts`). **Select all on open**: a click on the drawing or Enter on a block equation selects the whole source, and a click on an inline drawing selects its source; a new empty equation keeps its caret. The first version used a timer and lost typed keys (Chromium runs input before timers: a quick `\frac` became `frac`), so the selection is made in a microtask right after BlockNote opens the source. **Colours**: BlockNote's highlighting already colours plain-content blocks and inline content that declare `meta.highlight`, so both equations name Shiki's `latex` grammar, already bundled for code blocks; commands, braces, numbers and letters get the code theme's colours in both themes (instead of a tokenizer of MyNote's own). **Repair from a Notion export** (Import menu): reads only the export's HTML for each Notion block's inline equations (not those in links) and image widths, finds the imported blocks through `import_origins`, and in one transaction turns code runs whose text is one of that block's equations into equations and sets missing image widths; open pages are saved first and patched after, and editor patches now refresh a present block whose stored props or content changed (`showsOtherData`; before, patches only moved blocks). Dry run on a copy of the user's workspace with their export: 655 pages read in 1.8 s; 483 of 522 inline equations and 2,132 of 2,166 image widths repaired in 0.5 s, the workspace check clean; the 39 other equations are in blocks with no import origin (never imported). The user's own workspace is untouched until they run it. Tests: `$$` around plain and code text, refused in a code block, undo and redo; the caret at the clicked character in block and inline sources; select all on click, Enter and inline click, a paste replacing it; more than one colour in a source (E2E, `equations.spec.ts`); the facts from export markup (unit), the repair with real code left alone, deleted blocks, widths set by hand and a second run (integration), `showsOtherData` (unit), and the menu repair patching an open page, after a reload, and a second run reporting nothing to do (E2E, `import.spec.ts`).
- **P11.11 link mentions** (2026-12-10): **Why imported links are URLs**: the user's export has 1,762 links to the web; 1,448 (538 YouTube) show their address as their text and 311 have words of their own. Notion's HTML export writes a link mention exactly like a pasted address (`<a href="X">X</a>`, no class or attribute; checked over the whole export), so the import cannot know which were mentions. **Turn links into mentions** takes a link whose text is its own address (as written, decoded, or without a final slash) for one: on the open page from the page menu (previews fetched, then one editor transaction, so one Ctrl+Z gives them all back), and on the whole workspace from the Import menu (counted outside the trash first, a backup offered, previews fetched 4 at a time and written in batches of 25, one transaction each, open pages patched; Cancel keeps what is done; failed addresses stay URLs, are listed, and are all a second run finds). Not built as planned: a per-host pace (4 at a time overall is gentle enough for 1,448 links) and the faint spinner beside a loading link (the menu shows "Loading preview…", and a key closes it while the fetch goes on and applies). **Look**: the site's icon, the author or site in grey, the title underlined, the pointing hand; YouTube's mark is drawn by the app instead of fetched, so every video mention, old ones included, shows it. Icons: the first non-SVG icon the page names, else `/favicon.ico`, stored as an asset (ICO is now an image type); the main process keeps icon bytes by origin while it runs, so a site's icon is fetched once (bytes, not IDs: an asset ID belongs to one workspace). `webMention` gains `description` and `iconAssetId`. **Card**: half a second on a mention opens a card from stored data only (the embed's look for a video, the bookmark's for a page), with ↻; a key, scroll, press elsewhere or leaving closes it; not while a mouse button is down (box selection, block drag). **Paste menu**: Mention, Embed video (YouTube), Bookmark, URL, Mention highlighted; ↑/↓, Enter, Escape, other keys type. A Notion paste builds web mentions from `lm` records (address, title, author, site, description) with no fetch; one with a non-web address keeps its title as text. **Handle**: `grab` over ⋮⋮, `grabbing` everywhere while dragging (`data-block-dragging` on the root). Found while testing: a click on a mention opened the link with `shell.openExternal` even in hidden test windows, so a test helper that clicked the middle of a line opened the real browser on the computer running the tests (that happened during this work). Hidden test windows now record web links (`__mynote.openedLinks`) instead; the menu opens a frame after the paste, so tests wait for it before Enter. Tests: bare links, replacing, mentions with icon and description through the codec and Markdown, ICO, Notion `lm` (unit); icons named by the page, SVG skipped, `/favicon.ico`, once per site with the cache, none for bookmarks (integration, `fetcher.test.ts`); counting outside the trash, converting with real code and words-of-their-own links left, search text, a second run (integration, `link-mentions.test.ts`); and E2E (`link-mentions.spec.ts`): menu order, highlight and keys, the mention's icon, channel and title, the pointer, the card for a video and a page, ↻, a click on the card and on the mention opening the link (recorded), Escape and typing keeping a URL, ↓ Enter a bookmark, a failed preview, offline after a restart; a Notion link mention with no fetch; the page command with one undo and redo; the workspace dialog's count, conversion, report and second run; `grab` and `grabbing`.
---

## P12 — Links and web tabs

Goal: a link in a note opens the way the user means it, fast: a quick look inside MyNote in a private web tab (a plain click), the computer's browser (Ctrl+click), or one of the user's Chrome profiles, where their accounts are signed in (from a menu, as Chrome's own "Open link as"). Design: `design/web-tabs.html` (separate from the UI prototype; pick a state in its panel).

A web tab is deliberately small for now: a place that sends the request and shows the page, like an incognito tab, with no sign-ins kept, no downloads, no extensions and no history page. It may grow later (P12 leaves room for that; nothing here should make a fuller browser harder), but only what is listed below is built now.

P12.1 needs nothing from P11 and may start before P11 is finished.

### Tasks

- [x] **P12.1 Link menu, copy link, open in a Chrome profile.** For web mentions, bookmarks and plain links in text.
  - **Hover card.** The ↻ in the mention's card is replaced by **Copy link**; after a click it shows "Copied" for a moment and the card stays open. Bookmark blocks get the same Copy link among their hover tools.
  - **Right-click menu.** Open in web tab (once P12.2 lands; until then the first item is Open in browser), Open in Chrome (or the default browser), **Open link as ▸** Chrome's profiles and an incognito window, Copy link; then Refresh preview (moved here from the card), Show as ▸ Mention / URL / Bookmark / Embed (where it applies), Edit link, Remove link (keeps the text). The menu key and Shift+F10 open it on a selected mention.
  - **Chrome profiles.** The main process reads Chrome's `Local State` (`%LOCALAPPDATA%\Google\Chrome\User Data`) each time the menu opens: each profile's folder, name and picture (the Google photo in the profile folder, else a coloured letter). The renderer gets names, pictures and opaque tokens, never paths or emails; nothing about the profiles is stored. Opening runs `chrome.exe --profile-directory=<folder> <url>` (the executable from the registry's App Paths) with an http(s) address checked by zod; a running Chrome opens it in that profile's window. Edge and Brave use the same layout and are added if they are installed. When Chrome cannot be found or `Local State` cannot be read, "Open link as" is not shown and nothing else changes.
  - **Tests.** Reading `Local State` samples (written by hand, no real profile data), missing or malformed files, the command line built for a profile and for incognito (unit); in hidden test windows the main process records the profile and address instead of starting Chrome (as `openedLinks` does), so E2E checks the menu, the submenu, Copy link (by pasting), "Copied" in the card, Refresh preview and Show as, and that nothing was launched.
- [x] **P12.2 Web tabs.** A new kind of tab in the existing tab strip.
  - **Opening.** A plain click on a mention, a bookmark or a link in text opens it in a new web tab in front; Ctrl+click opens the computer's browser; a middle click opens a web tab behind. Ctrl+T and the + button open today's "Open in new tab" dialog; its first row, **Start page**, opens a web tab on the start page (P12.3), where the address is typed. (Decided 2026-12-10, replacing a Pages | Web switch that also took typed addresses: the address is typed on the start page anyway.)
  - **The bar.** Back, forward, reload (Stop while loading), start page; the address (host in full, path faded; Ctrl+L or a click to edit; Enter goes, words search the web); ★ save to the start page; copy link; a **Private** mark; **Open in Chrome** with ▾ for profiles (P12.1); ⋯ with Clear private data and Open in default browser. The tab shows the site's icon and title, a spinner while loading, and a small private dot.
  - **Private and closed with the app.** All web tabs share one in-memory session (no `persist:` partition), so cookies, storage and the cache live only while MyNote runs. **When MyNote closes, web tabs close for good**: `ui-state.json` keeps page tabs only, so nothing starts again with the app and nothing about browsing is saved. No history beyond each tab's back and forward.
  - **Locked down.** The page runs in a `WebContentsView` with `sandbox`, `contextIsolation`, no preload and no Node; it cannot reach MyNote's session, protocol or bridge. Every permission request is refused (camera, microphone, location, notifications, ...), downloads are cancelled, `window.open` and target-blank links open a web tab, and only `http`/`https` load (`file:`, `mynote-asset:`, `javascript:` and app links are refused, typed or followed). Certificate errors show MyNote's error page with no way past. The user agent is Chrome's, without "Electron".
  - **Drawing over it.** The view is native and covers anything the renderer draws, so while a dialog, menu, the command palette or the floating sidebar opens over a web tab, the view is hidden and a snapshot of it (`capturePage`) shown instead, until they close. The view follows the tab area's size and hides when another tab is shown.
  - **Memory.** At most a few web tabs stay loaded (number decided while building, around 4); older background ones are unloaded and load again when shown.
  - **Errors.** No connection, a timeout, a refused address or a bad certificate show a page drawn by MyNote with Try again and Open in Chrome.
  - **Design rule.** ARCHITECTURE.md changes with this task: the app itself still makes no remote requests except previews; web tabs are a separate, isolated session that loads only what the user opens. `url-policy.ts` keeps guarding the app's own session.
  - **Tests.** Address parsing (address or search, refused schemes) and the tab model without restore (unit); E2E against the local fake web server only (`MYNOTE_E2E_FAKE_WEB`): a click on a mention opens a web tab with the page's title and icon, Ctrl+click records an external open, back/forward/reload, typing an address and words, refused schemes and a certificate error page, a permission request refused, a download cancelled, `window.open` becoming a tab, the snapshot under a dialog, and after a restart no web tab and no cookie from the last run. Never the real web, and never the user's own browser.
- [x] **P12.3 Start page and saved sites.** The page a new web tab opens on: an address box with the focus and a grid of saved sites with their icons (click opens here, Ctrl+click in a new web tab, ⋯ to edit, remove or open in Chrome, drag to reorder, Add site), and a line saying web tabs are private. ★ in the bar saves the current page with its title and icon. Saved sites live in the workspace (a small table, kept by archives and backups; icons as assets), not in the private session. Tests: the store operations and an archive round trip (integration); adding from ★ and from Add site, editing, removing, reordering, opening, and the sites still there after a restart (E2E).

### Done when

- A click on a link in a note shows the page in a web tab within MyNote, Ctrl+click opens the computer's browser, and every link has a menu with Copy link and Open link as for each Chrome profile.
- Closing and reopening MyNote leaves no web tab open and no cookie, storage or history from the web tabs; saved sites remain.
- The web session cannot reach MyNote's data, bridge or protocols, refuses permissions and downloads, and loads only http and https (each covered by a test).
- `pnpm check` and all three test layers pass.

### Evidence

- **P12.1 link menu** (2026-12-10): right-click on a web mention, a bookmark, an embed or a web link in text opens the link menu: Open in browser, Open link as ▸ each profile of Chrome, Edge and Brave (whichever are installed) and their private window, Copy link; a mention adds Refresh preview (moved from its card), Show as ▸ URL / Bookmark / Embed video (below the line, or in its place when the mention was alone) and Remove link (keeps the title), one undo step each, with the focus back in the page. The mention's card has Copy link in place of ↻ ("Copied" for 1.4 s, the card stays open); bookmarks and embeds have it beside ↻. Profiles come from `Local State` each time the menu opens (`src/main/browser-profiles.ts`, plain Node): the name as Chrome's menus show it (given name, then the profile's own; never the email), the highlight colour or a palette colour, the Google photo when it is a small PNG; folder names that could be paths are skipped. The renderer gets one-time tokens; a new listing voids the old ones. The browser starts with `--profile-directory=<folder>` (or `--incognito` / `--inprivate`) and the address as its own argument, no shell; the executable comes from Program Files, `%LOCALAPPDATA%` or the registry's App Paths. The shared menu (`ui/menu/Menu.tsx`) gained submenus (hover, → or Enter; ← back), round avatars, hints and headings. Found while building: React's enter events never reached a menu portaled out of an editor's inline node view (the mention), so submenus open on mouse moves; a portaled menu or card also passed its clicks to the mention through React (a click on the card opened the link twice), so both stop them. Not built: Edit link for a mention (Show as URL, then BlockNote's link toolbar, does it) and the menu key / Shift+F10 on a selected mention. Test builds never read the computer's browsers: hidden windows read `MYNOTE_E2E_BROWSERS` or nothing, and record what would open. Tests: names, colours, `Local State` parsing (hidden, guest and path-like entries, broken files), the command line, pictures, tokens voided by a new listing, non-web addresses refused (unit, `browser-profiles.test.ts`); and E2E (`link-actions.spec.ts`): the menu's items, profiles by mouse and keyboard, the incognito window, Open in browser and Escape, no Open link as without browsers, Copy link from the menu and the card checked by pasting, "Copied", Show as URL and Bookmark with one undo each (Embed video needs a YouTube address, which E2E tests no longer use, so it has no E2E test), Remove link, the bookmark's and a text link's menus; Refresh preview from the menu in `link-mentions.spec.ts`. Afterwards (2026-12-10, from the user's use): links turned into mentions could no longer be found by pasting their address into Ctrl+K, since only the title is the block's text. `search_text` now adds each web mention's address after the text (`blockSearchText`; version 3 rewrites older rows once at open), and search checks candidates against the text followed by those hidden terms, while snippets still show the text alone. Tests: the hidden terms from paragraphs and table cells (unit), finding by a whole or partial address and the refresh at open (integration), Ctrl+K with a pasted address (E2E). `pnpm check` passes; unit 352, integration 174, E2E 104 (without the five tests that use YouTube addresses: A10 and four in `link-mentions.spec.ts`, not run by request).
- **P12.2 web tabs** (2026-12-10): a click on a web mention (or its card), a bookmark, an embed's title or a web link in text opens a web tab in front; Ctrl+click opens the computer's browser; the middle button opens a web tab behind, which loads at once (text links: left button only, BlockNote's click handler). The link menu starts with Open in web tab. Ctrl+T and + open the new-tab dialog with a **Start page** row first, above the pages (shown while nothing is typed, or for `web` and `sta…`); the address is typed on the start page. The bar: back, forward, reload (Stop while loading), start page, the address (host in full, the rest faded; a click or Ctrl+L edits it, Enter goes, words search Google, other schemes get a notice), Copy link, **Open in browser ▾** (one button listing the browser profiles of P12.1, or the default browser when none is found), ⋯ with Clear private data. The bar's two menus are native menus (`menu.popup`, `src/main/native-menu.ts`), drawn by the system above the page, so a playing video is not frozen behind a snapshot (decided 2026-12-10, after the HTML menus froze YouTube; the Private mark was dropped then too). The tab shows the site's icon and title, a spinner while loading and a purple private dot. The start page has the address box and the private note (saved sites are P12.3). Pages live in `src/main/web-tabs.ts` (`WebContentsView`, sandboxed, no preload, partition `mynote-web` in memory); the renderer's tab model holds `{ kind: 'web', url }` tabs that `savedSession` leaves out of `ui-state.json`. Permissions (the external-protocol one included) are refused, downloads cancelled, non-http(s) navigations refused (`file:` links are stopped by Chromium before MyNote sees them), new windows become web tabs, and MyNote draws its own error page with Try again and Open in browser. While a dialog, an HTML menu or the floating sidebar is open, a snapshot stands in for the page; it is taken before the view is hidden (a hidden view captures nothing, and the main process answers both requests at once, so the renderer waits for the picture). Keys MyNote needs are passed on from the page; Ctrl+L in a web tab edits the address rather than locking. At most 4 pages stay loaded (`MAX_LOADED`). Different from the plan: no ★ in the bar yet (it saves to the start page, P12.3); "Open in Chrome" reads "Open in browser ▾" and lists every browser's profiles; no Private mark in the bar; toasts are drawn under a web page; a certificate error page has no E2E test, since test builds answer every web tab request from the local stand-in without TLS (the error names are mapped in `errorText`, and a dropped connection tests the page). Tests: typed addresses, searches and refused schemes (unit, `web-address.test.ts`); the user agent, allowed requests and passed-on keys (unit, `web-tab-rules.test.ts`); web tabs in the tab reducer and the saved session (unit, `tabs.test.ts`); and E2E (`web-tabs.spec.ts`, against a local stand-in for the web only): a click opening a web tab with the page's title and icon, a link inside the page, back and forward (button and Alt+→), a typed address and words, a refused scheme, Ctrl+click recorded as a browser open, a middle click loading a tab behind, Ctrl+W closing the page and Ctrl+Shift+T reopening it; Open in browser ▾ and ⋯ as native menus (recorded by test builds: the profiles with their colours, a profile chosen, Clear private data clearing a cookie, the page never covered); a permission refused, a download cancelled, an app link refused, a target-blank link becoming a tab, the error page and Try again, the session not persistent; the new-tab dialog's Start page row (first, hidden by a page's name, found by `web`), the start page, the snapshot under a dialog with the view hidden and shown again, Ctrl+T pressed in the page reaching MyNote, a cookie shared within a run, and after a restart no web tab and no cookie. The P12.1 link menu tests count the new first item; the YouTube test in `link-mentions.spec.ts` that clicked a mention and its card now Ctrl+clicks them (not run, by request). `pnpm check` passes; unit 367, integration 174; E2E without the five YouTube tests: 102 of 107 passed in the full run, and the five that failed (three copy/paste tests, the P12.1 menu's keyboard steps, and the smoke test's list of bridge functions, which now includes `onWebTab` and was updated) passed when run again alone, 14 of 14, and the first three 3 of 3 each.
- **P12.3 start page and saved sites** (2026-12-10): the start page shows the address box (with the focus) and a grid of saved sites with their icons; a click opens a site in this tab, Ctrl+click or the middle button in a web tab behind; ⋯ on a tile (or a right-click) has Open in new web tab, Open in browser ▸ the browser profiles, Copy link, Edit… and Remove; tiles are dragged to reorder (a line shows where it lands); **Add site** opens the same dialog empty. ★ in the address opens "Save to the start page" with the page's title, address and icon, and is filled once the page is saved (the address compared without `#part` or a trailing slash), when it opens Edit site with **Remove**. Removing shows a notice whose Undo puts the site back where it was, icon included. A site saved by hand takes the page's icon the first time it is visited. Saved sites are a workspace table, `saved_sites` (migration `0006_saved_sites`, `packages/store/src/sites.ts`: http(s) only, the host as the name when none is given, fractional sort keys, each operation one transaction), with the icon an asset (`source: 'site'`, the page's icon redrawn by the renderer as a 64 px PNG so every format arrives as one the store serves). The workspace check covers them; backups copy them with the database; archives carry `sites.json` from archive version 2 (version 1 archives open with no saved sites; older MyNote refuses a version 2 archive as newer). Bridge: `sites.list`, `sites.add`, `sites.update`, `sites.remove`, `sites.move` (worker). Different from the plan: no "Edit" mode for the whole grid (each tile has ⋯ instead); the start page does not filter saved sites as you type. Tests: adding (name from the host, address trimmed), refused schemes and unknown icons, editing, moving before a site and to the end, removing (integration, `sites.test.ts`); the archive round trip with saved sites and an icon, a version 1 archive opening with none, a version 3 archive refused as newer (integration, `archive.test.ts`); E2E (`web-tabs.spec.ts`): ★ with the page's title, address and icon, the filled ★, Add site with a refused scheme then a typed address, a letter icon, Edit from ⋯, a drag that reorders, the middle button opening a tab behind and a click opening the site here, Remove from ★ and Undo restoring the order, and the sites with their icon after a restart. `pnpm check` passes; unit 367, integration 178; E2E 109 of 109 without the five tests that use YouTube addresses (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`, not run by request).

---

## P13 — Desktop app basics

Goal: MyNote behaves like the desktop apps people use every day (Chrome, Claude, Notion): tabs in the window's title bar, tabs that switch back instantly, zoom (Ctrl +/−, Ctrl+scroll, pinch on a touchpad) with Chrome's indicator, find in page with Ctrl+F, and spellcheck. Planned 2026-12-10 from the user's comparison with Chrome.

Zoom and find act on the **page area only** (decided 2026-12-10): the sidebar, the tab strip and the bars keep their size, as Chrome's toolbar does. Note pages and web tabs work alike, though they are built differently (a note page is part of MyNote's renderer; a web tab is its own `WebContentsView`).

P13 needs nothing from P12 beyond what is built, and may start before P11 is finished.

### Tasks

- [x] **P13.1 Tabs in the title bar.** Windows' own title bar ("MyNote") goes; the sidebar button and the tabs sit in the top row, as in Chrome.
  - **Window.** `titleBarStyle: 'hidden'` with `titleBarOverlay`: Windows still draws minimize, maximize and close (with Windows 11's snap layouts on maximize), the rounded corners and the shadow. The overlay's colours follow the theme (`setTitleBarOverlay`). The tab row keeps clear of the buttons with `env(titlebar-area-*)`.
  - **Dragging the window.** Empty space in the top row is a drag region (`-webkit-app-region: drag`): drag moves the window, a double-click maximizes, a right-click opens the system menu. Tabs, the + button and the sidebar button are `no-drag`, so they keep every mouse event: clicks, the middle button, right-click and dragging a tab to reorder it work as today. (A drag region only takes the mouse where it is set; Chrome does the same with its own hit-testing.) Not built: dragging a tab out into a new window (MyNote has one window).
  - **Layout** (decided 2026-12-10). The sidebar runs the full height of the window, as in Notion and Claude; its top row lines up with the tab row and its empty space is a drag region too. The tab row spans the rest of the width, up to the window buttons.
  - **Window state.** Size, position and maximized state are remembered per device (`settings.json`) and restored at start, kept on a screen that still exists.
  - **Web tabs.** The `WebContentsView` follows the tab area as it does now; menus from the top row draw over it as P12.2 does.
  - **Tests.** E2E: the top row's regions (`no-drag` on tabs and buttons, drag on the gap), tab reorder by drag still works, the window state restored after a restart (bounds read from the main process). Hidden test windows stay frameless.
- [x] **P13.2 Tabs that switch back instantly.** Today a tab switch unmounts the editor, loads the page from the worker again ("Loading…"), rebuilds the document and then sets the scroll position, which jumps once content that loads late (images, code colours, equations, database views) changes the height (§9.2 "Only the active tab is live").
  - **Kept tabs.** The last few page tabs used (number decided while building, around 4) stay mounted but hidden (React's `<Activity mode="hidden">`, `inert`, `content-visibility: hidden`), so switching back shows them as they were, scroll and caret included. Very large pages are not kept (limit decided by measuring memory). A hidden editor is flushed when it is hidden.
  - **One page, one editor.** §9.2 and §8.5 change: at most one *shown* editor per page. Opening a page that a hidden tab holds drops that tab's editor first. Patches from outside the editor (§8.5) reach hidden editors too, or drop them.
  - **Tabs not kept.** The scroll position is saved as an anchor (the top block's ID and an offset), not pixels, and the page stays invisible until it is restored, so no jump shows. Images record their size so space is held before they load.
  - **Tests.** E2E: switching away and back shows no "Loading…" and the same scroll position and caret; a page open in a hidden tab opened in another one; edits in a tab then hidden are saved; an anchor restored on a page whose images load late. A timing check: switching back to a kept tab under a set budget (measured, then written down).
- [x] **P13.3 Zoom with Ctrl +/−, Ctrl+scroll and Ctrl+0.**
  - **Note pages.** CSS `zoom` on the page area (the main view and the side peek), so text reflows to the width as in Chrome. Chrome's steps: 25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500 %. One level for every note page, kept per device. Ctrl+scroll is caught in the page area (`wheel` with `ctrlKey`, not passive).
  - **Web tabs.** `setZoomLevel` on the tab's own page, kept per site as Chrome does; Ctrl+scroll arrives as Electron's `zoom-changed`.
  - **Indicator, like Chrome.** While zoom is not 100 %, a magnifier pill in the view bar (or the web tab's address) shows it; each change shows a bubble "110 %  [−] [+]  Reset" that hides after about 1.5 s; a click on the pill opens it. The page menu has the same controls.
  - **Checks while building.** The caret, clicks, selection, block selection, block drag and BlockNote's menus land in the right place under `zoom` (Chromium has treated `zoom` as a standard since version 128); the web tab's view bounds stay right.
  - **Tests.** Unit: the zoom steps. E2E: keys and Ctrl+scroll change the level, the sidebar and tab strip keep their size, the indicator and its bubble, Reset, the level after a restart, a web tab's level by site; clicking text and selecting under 150 %.
- [x] **P13.4 Pinch to zoom on a touchpad.** Pinch magnifies the view without reflowing the layout (visual zoom), as Chrome does, and only the page area.
  - **Web tabs.** Chromium's own pinch zoom, turned on for the tab's page only (`setVisualZoomLevelLimits(1, 3)`; Electron turns it off by default).
  - **Note pages.** Built by MyNote: a pinch arrives as `wheel` events with `ctrlKey` and small fractional `deltaY` (a mouse notch gives ±100 or 120), so the page area scales its content with `transform: scale()` around the pointer; two fingers pan; Ctrl+0 or pinching back to 100 % resets it. No indicator bubble, as in Chrome.
  - **Spike first.** On a real precision touchpad: telling a pinch from Ctrl+scroll, and ProseMirror's caret, clicks and BlockNote's menus under a transform. If the spike fails, pinch on note pages falls back to the page zoom of P13.3, and the evidence says so.
  - **Tests.** Unit: telling pinch from a mouse notch from the events' values. E2E: synthetic pinch `wheel` events scale the page area and not the sidebar; Ctrl+scroll still changes the page zoom; reset. A manual check on a real touchpad (release checklist).
- [x] **P13.5 Find in page (Ctrl+F).** A bar in the page area's top-right corner, like Chrome's: the box, "3/12", ↑, ↓ and ×.
  - **Keys.** Enter and Shift+Enter, F3 and Shift+F3, Ctrl+G and Ctrl+Shift+G step through matches; the selected text fills the box when it opens; Escape closes it and selects the current match.
  - **Note pages.** MyNote's own search over the editor's text, drawn with the CSS Custom Highlight API (`CSS.highlights`): every match yellow, the current one orange, scrolled into view. It never changes BlockNote's DOM (CLAUDE.md, Known traps). Matches follow the search rules for accents (`packages/model/src/search.ts`). A match inside a closed toggle opens it when it becomes current. Database views and the side peek: decided while building (at least the main page's text).
  - **Web tabs.** Chromium's own find (`webContents.findInPage`, `found-in-page`, `stopFindInPage`) on the tab's page. The bar lives in MyNote's renderer, a different page, so its own box is never found.
  - **Tests.** Unit: the matcher (accents, case, overlaps). E2E: counts, stepping and wrapping, the highlight, a match in a closed toggle, Escape selecting the match, typing in the page while the bar is open updating the count; in a web tab, counts and stepping against the local stand-in.
- [x] **P13.5b Match case, whole word and accents, in Ctrl+F and Ctrl+K.** Three on/off toggles at the right of the find bar's box and of the search dialog's box, as in VS Code: "Aa" Match case, "ab" (underlined) Match whole word, "ă" Match accents. Independent of each other; one setting per device shared by both boxes (planned 2026-12-10 from the user's request: Chrome's find has no options, VS Code's and Firefox's do).
  - **The accent rule changes for everyone** (decided 2026-12-10), with every toggle off: *the marks typed must be there; the ones not typed are free*, per character. Today a word typed with any mark must match every mark, so "thê" finds only "thê". After: "the" finds the, thế, thể, thề, thé… (as today); "thê" finds thê, thế, thề, thể, thễ, thệ (new); "thế" finds only thế (as today); "d" finds d and đ, "đ" only đ (as today). Letters compare by their base (NFD, đ as d with a stroke) and the query letter's marks must be a subset of the text letter's. One rule in `packages/model/src/search.ts`, used by Ctrl+K (`matchSearch`, `searchSnippet`) and Ctrl+F (`ui/find/match.ts`, which moves onto it). ARCHITECTURE.md §6.9 and its changelog record the change.
  - **Match accents** ("ă", Firefox's Match Diacritics): every letter's marks must equal the query's, none included, so "con" finds only "con", not còn, cơn or cón; for English words in Vietnamese notes.
  - **Match case** ("Aa"): letters compare with their case. Accents still follow the rule above.
  - **Match whole word** ("ab"): Ctrl+F: a match must start and end at a word boundary (letters, digits and marks make words). Ctrl+K: each query word must be a whole word of the text instead of the start of one. With several words in Ctrl+F, the boundaries are at the ends of the whole query.
  - **Ctrl+K in the store.** `search.query` takes `{ matchCase, wholeWord, matchAccents }` (zod-checked; absent means off). FTS5 still narrows the candidates and `matchSearch` decides, reading candidates until `limit` matches are found, as now. The index that keeps accents (`blocks_fts_exact`) now only fits Match accents (with every word's marks spelt out, unaccented words included); otherwise the folded index, since a partial word ("thê") cannot be a prefix query on the exact one. Whole word asks FTS5 for whole tokens (no `*`) where that is exact. Title matching follows the same options. Snippet highlights follow them. Measured with `pnpm bench` (100,000 blocks) against the 50 ms budget for each option alone and all three, with a common word and a rare one; if a case misses it, the evidence says which and how it is bounded.
  - **Ctrl+F.** Note pages: the options go to the matcher. Web tabs: Match case goes to Chromium (`findInPage({ matchCase })`); Electron's find has no whole-word or accent option, so those two are shown disabled in a web tab's bar with a tooltip saying so (checked against Electron 45 while building). Changing a toggle searches again at once and keeps the place as a new query does.
  - **UI.** Toggle buttons inside the box's right end (`aria-pressed`, a tooltip with the shortcut), the same component in both boxes. Alt+C, Alt+W and Alt+A toggle them while the focus is in the box (VS Code's keys; Alt+A is MyNote's for accents). The setting is kept per device in `ui-state.json` (`findOptions`, read and written through the main process like `pageZoom`, with operations validated by zod).
  - **Tests.** Unit: the new accent rule as a table (the, thê, thế, thé, d/đ, decomposed text, upper case), each option alone and together, whole-word boundaries (punctuation, digits, a multi-word query), for both matchers. Integration: `searchWorkspace` with each option (case, whole word, Match accents finding "con" but not "còn", partial "thê"), the index chosen, titles and snippets. E2E: the toggles and Alt keys in the find bar and in the search dialog change the count and the results, the setting shared by both and kept after a restart; in a web tab Match case changes Chromium's count and the other two are disabled. `pnpm bench` before and after (results in the evidence).
- [ ] **P13.6 Spellcheck.** Misspelt words underlined while writing, with suggestions on right-click, turned on and set up in Settings.
  - **Research first.** Which spellchecker Electron 45 uses on Windows: the Windows spell checking API (no downloads, the languages Windows has) or Hunspell dictionaries, which Chromium downloads from Google by default and so break the rule on remote requests unless MyNote ships them or points `setSpellCheckerDictionaryDownloadURL` at a local copy. Whether a Vietnamese dictionary exists, and its license (`pnpm check:licenses` rules: no GPL). Record the outcome in ARCHITECTURE.md.
  - **Settings.** A Spellcheck section: on or off, and the languages (English and Vietnamese at least, from what is available); kept per device. A personal dictionary: words added from the menu, listed with Remove.
  - **Right-click menu in text.** Suggestions first, then Add to dictionary, then Cut, Copy, Paste, Paste as plain text and Select all; the same menu without suggestions in inputs (search, address, dialogs). Links keep the P12.1 link menu, with suggestions on top when the word is misspelt.
  - **Where it checks.** Paragraphs, headings, lists, quotes, callouts, toggles, table cells and titles. Not in code blocks, equations, URLs or the address bar (`spellcheck="false"` set through the block specs, never on BlockNote's DOM afterwards). Web tabs: off (decided while building whether to offer it).
  - **Tests.** Unit: the menu's items for a word, a link and an input. E2E: turning it on in Settings reaches the session (read from the main process), Add to dictionary and Remove, the right-click menu in an input (Cut/Copy/Paste by pasting, see Known traps), no checking in a code block. Whether a word is underlined is a manual check (release checklist): hidden windows do not draw the underline reliably.
- [ ] **P13.7 Smaller things.** Tab right-click menu: Close, Close other tabs, Close tabs to the right, Duplicate (exists), Reopen closed tab. Optional, if it looks right with the new title bar: the Windows 11 Mica background (`backgroundMaterial: 'mica'`) behind the sidebar and top row. Tests: the tab menu's items (E2E).

### Done when

- The top row holds the sidebar button and the tabs; the window can be moved, maximized and snapped from it; tabs still reorder by drag; the window comes back where it was.
- Switching back to a recently used tab shows it at once, with no "Loading…" and no jump.
- Ctrl +/−, Ctrl+scroll and pinch zoom only the page area, with Chrome's indicator for the first two; Ctrl+F finds and steps through matches on note pages and in web tabs; Ctrl+F and Ctrl+K can match case, whole words and accents, and a partly accented word finds the words that carry those marks.
- Spellcheck can be turned on in Settings, makes no request MyNote's rules do not allow, and offers suggestions and a personal dictionary.
- `pnpm check` and all three test layers pass.

### Evidence

- **P13.1 title bar** (2026-12-10): the window has no title bar of its own (`titleBarStyle: 'hidden'`); the sidebar's head and the tab strip, 40 px, are the top row, with Windows' minimize, maximize and close drawn over its right end (`titleBarOverlay` in the sidebar's colours, changed with the theme) and the row keeping that space free with `env(titlebar-area-*)` (137 px at 125 %). The row and the open sidebar's head are drag regions; tabs, +, the sidebar buttons and the workspace menu are `no-drag`, so clicks, the middle button, right-click and dragging a tab to reorder it work as before. Chromium keeps a drag region under anything drawn over it unless that is `no-drag`: found while building, so the dialog scrim, menus, popovers, the mention card, body-level portals and BlockNote's and Mantine's floating parts are `no-drag` (`styles/base.css`). A closed sidebar's head, whose box still lies under the tab row, is `none`. The startup and password screens draw a drag strip at the top (`ui/window/DragStrip.tsx`). The window's size, position and maximized state are saved under `window` in `settings.json` (`main/window-state.ts`) after a move or resize and on close, and restored on a screen that still shows its top edge, else centred on the main screen, within the screen and above the minimum size. Found while building: at 125 % scaling Electron gives a window a few pixels more than asked (1002 × 702 becomes 1006 × 707, a framed window too), so saving what it reports grew the window on every restart; while the window keeps the bounds it opened with, the asked bounds are saved again. Hidden test windows keep their size only. Checked in a visible window with the real mouse (a scratch test, not kept): dragging the gap moved the window, a click on + opened the dialog, a double-click on the gap maximized it; three restarts kept 1002 × 702, and a maximized window came back maximized; the buttons match the dark theme. Tests: where the window opens (saved place on either screen, a missing screen, a sliver or above the screen, too large, too small, no position) and what is saved (unit, `window-state.test.ts`); E2E (`title-bar.spec.ts`): the regions of the row, the head, the buttons and the open sidebar button, a tab's menu and the dialog scrim over the row, tabs reordered by dragging, the head no longer a drag region when the sidebar is closed, and the size kept after a restart without growing; the password screen's drag strip (`password-lock.spec.ts`). Manual checks added to the release checklist (snap layouts, the system menu, both themes and scales). `pnpm check` passes; unit 375, integration 178; E2E 111 of 111 without the five tests that use YouTube addresses (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`, not run by request).
- **P13.2 kept tabs** (2026-12-10): the four most recently shown page tabs (`KEPT_TABS`, the active one included) stay mounted. Each renders through a portal into a host element of its own (`shell/tabs/KeptTab.tsx`) that sits in the views slot while its tab is shown and is taken out of the document while it is hidden, so editors, save queues and React state stay alive, and nothing hidden can be clicked, focused, found or matched by a test. Different from the plan: not `<Activity mode="hidden">`, which runs effect cleanups when hiding (the editor's save pipeline lives in one effect: its queue would be disposed and its change tracker rebuilt from the rows first loaded), and not `content-visibility` (the hidden DOM would stay in the document, under every query). The host keeps its scroll offsets and the element last focused in it (as a browser does, even when the focus had moved to the sidebar first) and puts them back before paint; entrance animations do not run again. A hidden tab is not kept when it shows a page that a more recent kept tab shows (one page, one editor; `keptTabIds` in `shell/tabs/tabs.ts`) or a page of more than 2,000 blocks. Measured (`pnpm bench:e2e`, `.tmp/bench-switch.md`, i5-1240P, 8 GB): switching back to a kept tab holding a 2,000-block page takes a median of 90 ms from the click to every block shown (runs 76–97 ms), against 640 ms to open that page; keeping it costs 67 MB in the renderer, hence the 2,000-block limit (three hidden tabs at most near 200 MB). The editor registry is a set: an editor is shown while its container is in the document (`EditorHandle.shown`); navigation and the page menu use shown editors, flushes and store patches reach every live one, and the block selection's window key listener ignores a detached editor. Scroll and peek actions name their tab, so a hidden view never changes the active one. Tabs not kept: the reading position is saved as an anchor too (the block at the top of the view and its offset, `mainAnchor` / `peekAnchor` in `View.scroll`, in `ui-state.json`); a page opened at a position stays invisible until placed by it, without the slide-in (it moved a page 8 px after it was placed, found while testing, so positions restored after a restart were off before this too), and a resize observer keeps the block in place while content above it lays out, until the reader scrolls, clicks or types, or 3 s pass. Different from the plan: images do not record their size; the observer runs after layout and before paint, so content growing late does not show as a jump, and no migration was needed. Tests: anchors per tab, closing a named tab's peek, the order tabs were shown in, which tabs are kept (the limit, a page shown elsewhere, a large page, behind a web tab) (unit, `tabs.test.ts`); E2E (`kept-tabs.spec.ts`): switching away and back shows the very same view, at the same scroll, with the caret where it was (typing continues the word), also by Ctrl+Tab; opening the page in another tab drops the hidden copy, which loads the edit made there; text typed just before switching is in the store; after a restart the anchored block is back at its offset, stays there when 420 px are added above it, and moves when the reader scrolls. Found by the full run: the Notion Repair test reloaded the window within the 500 ms the tab session waits before saving (a reload skips the flush a close or lock does), so it now waits for the saved session; the title bar test now waits for tab titles. `pnpm check` passes; unit 381, integration 178; E2E without the five tests that use YouTube addresses (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`, not run by request): 113 of 115 in the last full run, the two failures (the title bar test above, fixed, and the sidebar tree test in `pages.spec.ts`) passed 3 of 3 each when run again; in the run before, a databases test and a password-lock test failed once and passed alone.
- **P13.3 zoom** (2026-12-10): Ctrl +/−/0 (number row and keypad) and Ctrl+scroll zoom the page area by Chrome's 17 steps (`shared/zoom.ts`). Note pages: one level per device (`pageZoom` in `ui-state.json`), CSS `zoom` on the page column of the main view and the side peek; Ctrl+scroll counts only over a page and steps once per notch (deltas add up to half a notch). Web tabs: `setZoomFactor` on the tab's page; Chromium keeps it per site in the in-memory session, so nothing about browsing reaches the disk; keys and Ctrl+scroll inside the page are handled in the main process. Indicator: a magnifier pill in the view bar or the web address while not at 100 %, opening to "110 %  −  +  Reset" for 1.5 s on each change or until a click elsewhere when clicked; the page menu has Zoom in, Zoom out and Reset zoom. It opens inside the bar rather than as a bubble, so it never needs to cover a web page (a change from the plan). Checked under zoom with a probe: Floating UI places BlockNote's side menu and formatting toolbar right by itself; the selection tint, the code block controls, image resizing, `Menu` and `Popover` were placed in screen pixels and now divide by the page's zoom (`ui/zoom/css-zoom.ts`); the slash menu grew without end (BlockNote sets its `min-width` from its zoomed width on every update) and now uses MyNote's copy of its rules (`editor/suggestion-menu-position.ts`, with `@floating-ui/react` 0.27.20 as a direct dependency, BlockNote's version). Tests: unit `zoom.test.ts` (steps, keys, Ctrl+scroll), `pageZoom` validation and storage; E2E `zoom.spec.ts` (keys, Ctrl+scroll over the page and not the sidebar, sidebar, tab row and bar keep their size, the indicator opening and folding, its buttons, the page menu, the level after a restart; at 150 % a click between letters, a drag selection, the slash menu under the "/", the selection tint over its block) and `web-tabs.spec.ts` (a key in MyNote, a key and Ctrl+scroll in the page, per site across pages and sites, Reset, the note page unchanged). `pnpm check` passed; unit 391, integration 178; E2E 118 passed with the YouTube tests left out (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`). A real mouse wheel and keypad are a manual check (release checklist).
- **P13.4 pinch zoom** (2026-12-10): a touchpad pinch magnifies the page area from 100 % to 300 % without laying it out again, with no indicator. Spike: Chromium's synthesized touchpad pinch (`Input.synthesizePinchGesture`, source "mouse") reaches the page as `wheel` events with `ctrlKey`, fractions of a pixel summing to 100 × ln(scale), and no Ctrl key press, while Ctrl+scroll arrives after a Ctrl keydown with whole notches; so a pinch is told apart by the Ctrl key's real state (`ui/zoom/ctrl-key.ts`) and the size of the step (`isPinch`, `ui/zoom/pinch.ts`). No fallback to the page zoom was needed. Note pages: each view's scroll area (main, side peek) is drawn with `translate() scale()` inside a clipping frame (`page/use-pinch.ts`), around the fingers; scrolling moves the magnifier first, then the page; Ctrl+0 or pinching back to 100 % ends it; never saved. Under the transform, ProseMirror's clicks and selections and Floating UI's menus were right by themselves; the selection tint, box selection, block drag, code block controls, image resizing, the slash menu, `Menu` and `Popover` now use `drawScale` / `fixedSpace` (`ui/zoom/css-zoom.ts`), since a transformed area is also the containing block of the fixed elements inside it (checked: they scroll with it). Web tabs: Chromium's own pinch, `setVisualZoomLevelLimits(1, 3)` set for every page loaded (the test fails without it). Tests: unit `pinch.test.ts` (pinch or notch from the events' values, the scale per step, the point under the fingers, the limits, panning then scrolling); E2E `pinch.spec.ts` (synthesized pinches magnify the page area and not the sidebar, tab row or bar, panning, Ctrl+scroll still the page zoom, Ctrl+0, pinching back, a pinch over the sidebar; magnified: a click between letters, a drag selection, the slash menu, the tint, a box selection, the code language picker) and `web-tabs.spec.ts` (a pinch magnifies the web page without changing its layout or zoom, 300 % at most, on the next page loaded too, the note page untouched). Not checked here: a real precision touchpad (release checklist). `pnpm check` passed; unit 399, integration 178; E2E with the YouTube tests left out (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`): 111 of 121 passed in the full run, and the 10 failures (copy/paste tests whose pastes came back empty, plus two link-menu tests) passed 10 of 10 when run again.
- **P13.5 find in page** (2026-12-10): Ctrl+F opens a find bar for the active tab (`services/find.ts`, `ui/find/FindBar.tsx`): the box, "3/12" ("0/0" in red when nothing matches), previous, next and close; Enter/Shift+Enter, F3/Shift+F3, Ctrl+G/Ctrl+Shift+G and the arrows step and wrap; F3 or Ctrl+G with the bar closed opens it with the last query; the selected text, when it is a short piece of one line, is the query; Escape leaves the current match selected; another tab closes it. Note pages (`page/PageFind.tsx`, `page/page-find.ts`): the bar is in the main view's top-right corner; it finds in the main page's block text, code and table cells, anywhere in words as Chrome does, with the search rules for case and accents per word (`ui/find/match.ts`; decomposed letters count as one); highlights through the CSS Custom Highlight API (yellow, the current one orange), never in BlockNote's DOM; a new query starts at the first match in view; edits update the matches (mutation observer); the current match is scrolled to the middle, and a closed toggle holding it is opened through its button. Decided while building: not the title (an input, out of the Highlight API's reach), database views, equations' renderings or the side peek. Web tabs (`shell/web/WebFind.tsx`): Chromium's find (`web.find`, `web.stopFind`, `found` events); the bar sits in a row under the address bar, which moves the page's native view down; Ctrl+F, Ctrl+G and F3 in the page reach MyNote. Found while building: on Escape the page must take the focus before the find stops, or Chromium leaves no selection; and the bar's unmount must not stop the find a second time (it cleared the kept selection). Not built: the page's selected text as the query in a web tab. Tests: unit `find-match.test.ts` (anywhere in words, case, accents per word, whitespace, no overlaps, decomposed letters, empty), the find keys passed on from web pages (`web-tab-rules.test.ts`), `web.find` and `web.stopFind` validation; E2E `find.spec.ts` (the bar's place and focus, counts, every match and the current one highlighted, stepping and wrapping by every key and button, the closed toggle opened and its match scrolled into view, accents typed or not, 0/0, typing in the page updating the count, Escape selecting the match so typing replaces it, the selection as the query, ×, F3 with the bar closed, another tab closing it) and `web-tabs.spec.ts` (Ctrl+F pressed in the page, the page view moved down, Chromium's counts, stepping and wrapping, 0/0, Escape leaving the match selected in the page and the view back in place). `pnpm check` passed; unit 408, integration 178; E2E with the YouTube tests left out (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`): 116 of 123 passed in the full run; the password-lock failure passed when run again; six copy/paste tests (columns, Copy link, mouse selection, Notion code block, two in `pages.spec.ts`) failed again with empty pastes while the Windows clipboard itself refused every operation (`Set-Clipboard` failed outside MyNote for over a minute), and passed 6 of 6 once it worked again.
- **P13.5b toggles and the accent rule** (2026-12-10): the accent rule is now per letter, *the marks typed must be there, the ones not typed are free* (`sameLetter` on letters of base and marks in NFD, đ as d with a stroke; `packages/model/src/search.ts`), used by Ctrl+K and, through the model's letters, by Ctrl+F (`ui/find/match.ts`): "the" finds the, thế, thể, thề; "thê" thê, thế, thề, thể; "thế" only thế; "thé" thé and thế; "d" d and đ. Toggles "Aa", "ab", "ă" (`ui/find/FindToggles.tsx`) at the right of the find bar's box and the search dialog's, Alt+C, Alt+W, Alt+A from the box; one setting per device (`findOptions` in `ui-state.json`, operations `findOptions.get`/`findOptions.set`), passed to `search.query` and, for case, to `web.find`. In a web tab "ab" and "ă" are disabled with a tooltip: Electron 45's `findInPage` has `forward`, `findNext` and `matchCase` only (its type definitions). Different from the plan: the index that keeps accents still answers every word typed with a mark; a partly accented word is asked for as its Vietnamese spellings carrying the marks typed, joined by OR, one tone per syllable (`exactSpellings`, at most 64), since reading the folded index made a rare word whose unaccented form is everywhere slow ("dừ": 265 ms median at first). A regular expression per word built from the letters' possible forms (`quickCheck`) rejects most candidates natively before the letter-by-letter rules; a unit test checks it against the rules for 18 queries, 6 texts and every combination of toggles. Measured (`pnpm bench`, 103,011 blocks, plain and encrypted, median): the nine queries measured before stay within 1–6 ms (before: 1–7 ms); "dừ" 1.1 ms, "mơi" 3.0 ms, "ghi" with whole word 3.3 ms, with Match accents 2.8 ms, "du" with Match accents 1.4 ms, "dự án mới" with all three 5.4 ms. Over the 50 ms budget: Match case on a word found in nearly every block with no block in that case ("Ghi" in a lowercase fixture), 73 ms plain and 79 ms encrypted: it reads the 20,000 rows the scan allows (`MAX_SCANNED`), so it does not grow with the workspace. Tests: unit (the rule as a table with the user's examples, partial accents, d/đ, each toggle and their combinations, decomposed letters, `exactSpellings`, `searchIndexFor`, OR and AND in `ftsQuery`, the quick check against the rules; Ctrl+F's matcher with the toggles and word boundaries; the Alt keys' validation, `findOptions` in `ui-state.json`); integration (`search.test.ts`: "viêt" now finds Việt; each toggle and combinations, snippets marked by them; partial and full accents behind 400 near misses); E2E (`find.spec.ts`: Alt+A, Alt+W, Alt+C narrowing the count and the highlights, a click toggling without taking the focus, the setting after a restart in the search dialog, Alt keys there changing the results, the find bar sharing them; `web-tabs.spec.ts`: Match case changing Chromium's count, the other two disabled). `pnpm check` passed; unit 420, integration 180; E2E with the YouTube tests left out (A10 in `media.spec.ts` and four in `link-mentions.spec.ts`): 118 of 124 passed in the full run, and the six copy/paste tests that failed passed 6 of 6 when run again (the clipboard worked).


---

## P14 — Journal

Goal: daily writing with real dates and topics, readable by date and by topic, without rebuilding the month/week structure by hand (§14.3).

### Tasks

- [ ] **P14.1 Reusable pieces.** A typed date field on a block, a "label column + children" layout, a topic list scoped to an ancestor, a date-grouped view, a create-from-template action. Built for the Journal, but kept generic (§14.3, §14.5).
- [ ] **P14.2 Journal, week page and `journalDay`.** Registry entries (model and editor halves), containment, Today (button and Ctrl+J).
- [ ] **P14.3 Topics.** Topic list on the Journal; `#` picker and handle menu listing only that Journal's topics; worker validation; rename and recolor.
- [ ] **P14.4 Views.** Timeline and by-topic views; single-day editor rooted at a `journalDay`; month calendar and year heatmap if time allows.
- [ ] **P14.5 Conversion.** Command that turns Notion-style week tables into `journalDay` blocks and entries, with a review list for uncertain dates.

### Done when

- A week of writing, tagging and reading back by topic works end to end; conversion of a copy of the real journal reports every uncertain row and loses no text.

### Evidence

_(not started)_

---

## P15 — AI access (research first)

Goal: an AI agent answers questions about the notes in few steps, through tools shared by an MCP server and an in-app chat (§14.4). Tasks below are an outline; they are rewritten after R15.

### Research

- [ ] **R15** On a copy of real data: tool shapes and token budgets, Vietnamese keyword recall with FTS, whether semantic search is needed, MCP specification and client support, cloud versus local model for the in-app chat. Record the findings and decisions in ARCHITECTURE.md §14.4 and §15.

### Tasks (outline)

- [ ] **P15.1 Read API.** `search`, `timeline`, `day`/`week`, `read` (Markdown with block anchors), `outline` in `packages/store`; `aiExcluded` respected everywhere.
- [ ] **P15.2 `mynote-mcp`.** Read-only MCP server over stdio using the read API.
- [ ] **P15.3 In-app chat.** Chat panel with page context, citations that open blocks, consent before sending content to a cloud model.
- [ ] **P15.4 Semantic search** (only if R15 shows it is needed). Rebuildable `block_embeddings`, local model, hybrid ranking.

### Done when

- To be defined after R15.

### Evidence

_(not started)_

---

## P16 — User-defined blocks (research first)

Goal: users, or an AI from their description, add block types while the app runs, without changing the source (§14.5). Tasks below are an outline; they are rewritten after R16.

### Research

- [ ] **R16** Iframe sandboxing in Electron (sandbox attribute, CSP, dedicated protocol), the message API, the permission prompt, definition versioning, and how generated code is shown before it runs. Decide which levels of §14.5 to offer. Record the findings in ARCHITECTURE.md §14.5 and §15.

### Tasks (outline)

- [ ] **P16.1 Generic `custom` block and `blockDefinition`.** Storage and registry entries (§14.5).
- [ ] **P16.2 Declarative definitions.** Built on the reusable pieces from P14.1.
- [ ] **P16.3 Sandboxed widgets.** Iframe without network, narrow message API, user-approved permissions.
- [ ] **P16.4 Create from a description.** AI drafts a definition, the app previews it, the user approves it.

### Done when

- To be defined after R16.

### Evidence

_(not started)_
