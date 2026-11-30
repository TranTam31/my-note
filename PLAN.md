# MyNote — Plan

The order of work, what "done" means for each phase, and progress. The design itself (what to build and why) is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); section numbers below (§) refer to that document.

## How to use this file

- Phases run in order: P1 → P9. A phase starts when the previous one is done, unless a task says otherwise.
- Each task is a checkbox. Tick it only when its code is merged and its tests pass.
- A phase is **done** when every task is ticked, every check under **Done when** passes, and its **Evidence** is filled in.
- **Evidence** is a short dated note: commands run and their results, test counts, measured timings (with hardware), anything left open and why. No claim without a check that ran.
- When a task changes a design decision, update ARCHITECTURE.md (and its changelog) in the same change.
- Near phases (P1, P2) are broken into small tasks. Later phases are listed at a coarser level and get split further when they come close.

## Overview

| Phase | Name | Main result | Status |
|---|---|---|---|
| P1 | Bootstrap | Empty desktop app with editor, data worker, Drizzle and test harness | Not started |
| P2 | Block store core | One page edited and saved per block in the `blocks` table | Not started |
| P3 | Pages and links | Nested pages, sidebar, trash, side peek, tabs, mentions, backlinks, deep links | Not started |
| P4 | Editing parity | Notion-like selection, menus, keyboard rules, simple tables, Notion paste | Not started |
| P5 | Databases | Database block, Table and List views, records as pages | Not started |
| P6 | Media | Local images and files, link previews, bookmarks, embeds | Not started |
| P7 | Search | Full-text search with Vietnamese rules | Not started |
| P8 | Import, export, backup | Notion/Markdown/CSV import, native archive, backup and restore | Not started |
| P9 | Release validation | All acceptance scenarios, manual Windows checks, budgets, installer | Not started |

## Decisions to settle before a phase starts

| Question (§15) | Settle before |
|---|---|
| Drizzle and drizzle-kit versions with `node:sqlite`; migrator at app start | During P1 (task P1.6) |
| Toggle open/closed state: per block or per device | P2 |
| Purge window for soft-deleted ordinary blocks (30 days proposed) | P3 |
| Simple table storage: whole grid in one block, or rows as child blocks | P4 |
| Whether the Notion connector import can supply per-block `created_time` | P8 |

---

## P1 — Bootstrap

Goal: a desktop app that opens an editor offline, with the data worker, Drizzle migrations and every test layer wired up, so P2 can focus on the data model.

### Tasks

- [ ] **P1.1 Workspace setup.** pnpm workspace with `apps/desktop`, `packages/model`, `packages/store`, `packages/import`. Pin Node (22.16+ or 24) and pnpm through `packageManager`. Strict TypeScript project references. Prettier. `.gitignore` for build output, test results and workspaces created by tests.
- [ ] **P1.2 Electron shell.** electron-vite app on the current stable Electron (exact version). One window with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, no webview. Block external navigation, new windows, permissions and every remote request (allow the dev server origin only in unpackaged runs). Single-instance lock.
- [ ] **P1.3 Test-friendly windows.** When `MYNOTE_HIDDEN_WINDOW=1` (ignored in packaged builds), windows open off-screen, transparent, outside the taskbar and without taking focus, with background throttling off so the page still counts as visible.
- [ ] **P1.4 Editor.** BlockNote core, react and mantine at one exact version (no `xl-*` packages). Render an editor with the default schema. Bundle fonts and UI assets; nothing is fetched at startup.
- [ ] **P1.5 Preload bridge and data worker.** `worker_threads` worker started by the main process. Typed request/response channel (request ID, operation name, payload, result or typed error). Preload exposes named operations only; the main process validates each payload with zod before forwarding. A `ping` operation proves the round trip.
- [ ] **P1.6 Drizzle spike (gate).** Install `drizzle-orm` and `drizzle-kit` at exact versions. Confirm in the Electron runtime:
  - the official `drizzle-orm/node-sqlite` driver opens a database;
  - `schema.ts` with the `meta` table generates a SQL migration;
  - the migrator applies migrations at worker start;
  - a hand-written custom migration containing a multi-statement trigger is applied intact.
  Record versions and results in Evidence. If any of these fails, switch to the `better-sqlite3` driver with an Electron rebuild, record why, and update §5.
- [ ] **P1.7 Workspace folder.** Default workspace under the app's user data folder (`workspace/`), overridable in `settings.json`. A lock file prevents a second process from opening it. SQLite pragmas: WAL, `synchronous = FULL`, foreign keys on, busy timeout.
- [ ] **P1.8 Scripts.** `dev`, `dev:web` (renderer only), `typecheck`, `test:unit`, `test:integration`, `test:e2e`, `build`, `package:win`.
- [ ] **P1.9 Test harness.** Vitest projects `unit` and `integration` (integration tests use temp folders). Playwright launching the built app with a temporary `--user-data-dir`, hidden windows on by default, a helper to mock native dialogs. One smoke test: the window opens, the editor accepts text, the worker answers `ping`.
- [ ] **P1.10 Project guide.** `CLAUDE.md` with how to run, build and test, where test and dev workspaces live, commit rules, and known traps as they are found.

### Done when

- `pnpm dev` opens the editor; `pnpm typecheck`, `pnpm build`, `pnpm test:unit`, `pnpm test:integration` and `pnpm test:e2e` exit 0.
- The smoke E2E runs without any window appearing on screen.
- The app opens and edits with all network access blocked (automated check).
- The P1.6 gate result is recorded.

### Evidence

_(not started)_

---

## P2 — Block store core

Goal: one page loads from and saves to the `blocks` table one block at a time, durably, with built-in block types. No sidebar or multiple pages yet: the workspace has a root and one starter page.

### Tasks

**Model (`packages/model`)**
- [ ] **P2.1 Inline content and block types.** `Inline` type (§6.3); `BlockTypeDefinition` registry interface (§7.2); definitions for paragraph, headings 1–3, bulleted/numbered/check list items, toggle list item, toggle heading, simple table, and the `workspace` root. Each has zod schemas, `contentProps`, `text()`, `links()`, `canContain`, `loadChildrenWithParent`, `version`.
- [ ] **P2.2 Codecs.** Editor block ⇄ row for every built-in type. Round-trip tests: rich text with all styles and links, nested children, simple table with row/column/cell IDs, widths and header flags.
- [ ] **P2.3 Ordering.** Wrapper over `fractional-indexing`: key between neighbors, N keys for bulk insert, sibling reconciliation (keep a key if it still sorts between neighbors, otherwise generate). Tests: insert at start/middle/end, many inserts at one spot, bulk paste, ties broken by ID.

**Store (`packages/store`)**
- [ ] **P2.4 Schema and migrations.** `blocks`, `block_links`, `applied_batches`, `meta` in `schema.ts` (§6.10); generated migration; custom migration for `blocks_fts` and its triggers (used in P7, created now so the schema is final). Workspace initialization creates the root block and a starter page.
- [ ] **P2.5 Load page.** Recursive query (§8.1) returning live descendants, stopping below page and database blocks; tree builder sorted by `sort_key` then `id`.
- [ ] **P2.6 Apply changes.** One `BEGIN IMMEDIATE` transaction per batch (§8.4): idempotency through `applied_batches`; registry validation (type, schemas, containment); parents exist; no cycles; insert/update with `created_at` / `updated_at` rules (§6.8); soft delete and undelete on re-insert; `block_links` rebuilt for changed blocks only; `text` and `search_text` written by the codec.
- [ ] **P2.7 Workspace check.** A `checkWorkspace()` function verifying the invariants (§6.11) and reporting problems; also run at the end of every integration test.

**Renderer (`apps/desktop`)**
- [ ] **P2.8 Load into the editor.** Open the starter page: rows → BlockNote blocks via codecs; keep the `id → sort_key` map.
- [ ] **P2.9 Change capture.** `onChange` + `getChanges()` → dirty set and deleted set (§8.2); ignore changes MyNote applies itself.
- [ ] **P2.10 Save queue.** Flush 300 ms after the last change and at least every 2 s while typing; flush on navigation and before the window closes (the close waits for the acknowledgement). Build the batch (§8.3) with sibling key reconciliation. Status in the UI: Saving…, Saved (only after acknowledgement), Not saved · Retry.
- [ ] **P2.11 Failure and recovery.** Keep the dirty set on failure and retry with backoff. On a permanent failure, write the page tree to a recovery file; on the next start, offer to restore it.

**Quality**
- [ ] **P2.12 Integration tests.** Idempotent resend; resend with different content refused; invalid props/content refused; containment refused; cycle refused; soft delete then re-insert restores the same ID; `updated_at` unchanged by moves and UI-state props; links rebuilt per block; an acknowledged batch survives killing the worker.
- [ ] **P2.13 E2E tests.** Type, reload, content is back; A01 and A02 (§3.6) through save and reload (IDs as specified in §3.1); close right after typing loses nothing; force-kill after **Saved** loses nothing; recovery prompt after a forced save failure.
- [ ] **P2.14 Benchmarks and Drizzle gate.** Synthetic fixtures (one 2,000-block page, one 10,000-block page). Measure with Drizzle and with raw prepared statements: apply one changed block, load the 2,000-block page, list 1,000 page rows. Apply the §5.2 rule and record the decision.

### Done when

- Every test above passes; `checkWorkspace()` reports nothing on all test workspaces.
- Budgets met (§12.2): apply one changed block ≤ 5 ms; load a 2,000-block page ≤ 50 ms; no visible typing delay on the 10,000-block page.
- Editing one block writes one `blocks` row (verified by a test that counts written rows).
- The Drizzle gate decision is recorded.

### Evidence

_(not started)_

---

## P3 — Pages and links

Goal: many pages in a tree, with navigation, trash and links that never break.

### Tasks

- [ ] **P3.1 Page block.** Model and editor halves (§7.4): title and icon from the store, placement-only saves, `/page`, click and Shift+click, Turn into → Page (same ID, text becomes title, children become the body).
- [ ] **P3.2 Page operations in the worker.** Create, rename, move (cycle and containment checks), duplicate (new IDs, remapped internal mentions, "Title (1)"), trash and restore (§6.6), purge, trash list.
- [ ] **P3.3 Patches to open editors.** Worker results applied to open editors without undo entries; one page in at most one editor (§8.5).
- [ ] **P3.4 Sidebar.** Root's pages and expanded children (pages sitting directly on a page); drag (beside or inside), ⋯ menu (rename, duplicate, move up/down, Move to…, open in side peek, move to trash), Undo notice after a move; Trash view.
- [ ] **P3.5 Page view.** Editable title, breadcrumb, side peek with its own save queue, restored reading position.
- [ ] **P3.6 Mentions and links.** Inline `mention` (current title or text; struck through when in trash or missing); `/link to page`; Copy link to block; pasting a `mynote://` link inserts a mention; opening a block reveals collapsed ancestors, scrolls and highlights.
- [ ] **P3.7 Backlinks.** "Linked from" section per page.
- [ ] **P3.8 Deep links.** Strict parsing, single-instance handoff, queue until ready, refuse other workspaces (§9.1).
- [ ] **P3.9 Tabs.** Tab strip, `View` history per tab, only the active tab live (flush before switching), open in new tab (Ctrl/middle-click, ⋯ menu), keys, missing-page notice, `ui-state.json` persistence (§9.2).

### Done when

- A13 passes; dropping a page inside itself is refused (part of A15).
- Integration tests: move a linked toggle across pages and restore it from the trash with links intact; duplicate remaps internal mentions; purge leaves links as "missing".
- A18 passes (tabs survive restart with views, history and no lost edits).
- E2E: tree operations survive restart; side peek and reading position; deep link from a second process; foreign-workspace link refused.

### Evidence

_(not started)_

---

## P4 — Editing parity

Goal: daily editing feels like Notion (§3.1–3.5).

### Tasks

- [ ] **P4.1 Block selection.** Escape to select, arrows, Shift+arrows, Ctrl+A, Delete, Ctrl+D, Ctrl+C/X/V on blocks, Ctrl+Shift+↑/↓, Tab/Shift+Tab; ignore keys during IME composition.
- [ ] **P4.2 Block handle menu.** Turn into (keeps ID, content and children; drops props only the old type had), Duplicate, Delete, Colors, Copy link to block, Move to….
- [ ] **P4.3 Keyboard rules.** B1–B10 (§3.1), including slash insertion creating a new ID vs Turn into keeping it.
- [ ] **P4.4 Drag and drop.** Containment rules, cycle refusal, drop indicator, autoscroll, one undo step.
- [ ] **P4.5 Simple tables.** T2–T6 (§3.3): keys, header row/column, row/column menus, resizing, rectangular paste with size limits and a notice.
- [ ] **P4.6 In-app clipboard.** Internal block format plus HTML and plain text; exact characters for a partial text selection; new IDs and remapped links on paste.
- [ ] **P4.7 Notion clipboard import.** Capture sanitized clipboard samples from a Notion sandbox (text selection, two blocks, closed toggle, table, YouTube mention, database reference) with personal and workspace IDs replaced consistently; parser with limits, issues and fallback (§3.5, §11.1); fallback block for unsupported types; Paste report.

### Done when

- A01–A09, A11 and A15 pass (automated parts); manual checklist items for A14 (Telex/VNI) and A17 (real Notion paste) recorded.
- Sanitized Notion clipboard fixtures in `tests/fixtures/notion/` all parse without throwing.

### Evidence

_(not started)_

---

## P5 — Databases

Goal: `/table view` and `/list view` with records as pages (§6.7).

### Tasks

- [ ] **P5.1 Database block** (model and editor halves); records as page rows under it.
- [ ] **P5.2 Schema editing**: properties and options with IDs; rename, change type, delete, reorder.
- [ ] **P5.3 Views**: Table (TanStack Table) and List over the same records; view tabs; toolbar for filters, sorts, grouping and visible properties; widths saved per view.
- [ ] **P5.4 Query** in the worker with the §6.7 semantics and paging ("Load more").
- [ ] **P5.5 Records**: open in side peek with properties above the body; new records take group/filter values; delete moves to trash with Restore.

### Done when

- A12 and D1–D5 pass.
- Budget: a 1,000-record view (filter + sort + first 50) ≤ 30 ms.
- Editing a paragraph on the page hosting a database writes no record rows (test).

### Evidence

_(not started)_

---

## P6 — Media

Goal: local images and files, explicit link previews (§10).

### Tasks

- [ ] **P6.1 Asset store** (hashing, staging, type sniffing, size limit, startup cleanup) and `mynote-asset://` protocol.
- [ ] **P6.2 Image and file blocks**: paste, drop, `/image`, `/file`; Save a copy…, Show in folder.
- [ ] **P6.3 Link menu**: Dismiss, Mention, Bookmark, Embed; nothing fetched before a choice.
- [ ] **P6.4 Preview fetcher** with the network guards in §10; preview images stored as assets.
- [ ] **P6.5 Bookmark, embed and web mention**; player window without the app bridge.

### Done when

- A10 passes; previews read after restart with the network blocked.
- Integration tests: duplicate bytes stored once; interrupted writes cleaned up; private addresses refused before any request; redirect, size and time limits.

### Evidence

_(not started)_

---

## P7 — Search

Goal: search as you type (§6.9).

### Tasks

- [ ] **P7.1 Query** over `blocks_fts` with the matching rules (accents optional without accents, exact with accents; titles first; deleted content skipped).
- [ ] **P7.2 Search dialog** (Ctrl+P / Ctrl+K) opening the page at the highlighted block.

### Done when

- Vietnamese examples pass with and without accents.
- Budget: ≤ 50 ms over 100,000 blocks.

### Evidence

_(not started)_

---

## P8 — Import, export, backup

Goal: bring data in, get it out, keep it safe (§11).

### Tasks

- [ ] **P8.1 Safe ZIP reader** and tolerant HTML parser.
- [ ] **P8.2 Notion HTML export** import in two passes, databases with property types, attachments as assets, import report, `import_runs` and `import_origins`, source timestamps when available.
- [ ] **P8.3 Markdown and CSV** import (CSV asks for title column and column types).
- [ ] **P8.4 Native archive** export and open-as-new-workspace with checksum verification.
- [ ] **P8.5 Backup and restore** into a new folder; switch workspace and back to the default.
- [ ] **P8.6 Markdown export** of a page.

### Done when

- A16 passes.
- Archive round trip reproduces every row (IDs, timestamps, trash state), every asset hash and every link.
- ZIP traversal, absolute names and expansion bombs are refused.

### Evidence

_(not started)_

---

## P9 — Release validation

Goal: a packaged app ready for daily use on a copy of real data.

### Tasks

- [ ] **P9.1** All acceptance scenarios A01–A17 (§3.6): automated results plus the manual Windows checklist (real clipboard from Notion, Excel and Word; Telex/VNI; mouse drag and drop; deep links from outside the app).
- [ ] **P9.2** Performance budgets (§12.2) on the synthetic fixtures, recorded with hardware, startup, page-open and typing timings and memory.
- [ ] **P9.3** Offline operation, failed saves, interrupted import, backup restore and reopening after forced termination: no acknowledged save lost.
- [ ] **P9.4** Windows installer: protocol registration, license notices (BlockNote MPL-2.0 and others), reopening the packaged app.
- [ ] **P9.5** README: install, workspace location, backup and restore, import limits, how to read the data without the app.

### Done when

- Every check above passes on a copied test workspace.

### Evidence

_(not started)_
