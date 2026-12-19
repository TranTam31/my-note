# MyNote — Design

Status: draft for review, November 30, 2026. Nothing here is implemented yet.

MyNote is an offline, Windows-first desktop note app that replaces Notion for one person. It keeps the Notion habits that matter (nested pages, block editing, toggles, simple tables, databases, links to blocks) and stores everything in a local SQLite file the user owns.

**Vision.** MyNote starts as one person's Notion replacement, but it is built to be published as open source. It is production software, not a prototype: other people's notes will depend on it (goal 8). A web version is being considered but is not designed yet (section 15).

This document is the single source of design decisions. Sections 1–3 say what to build, sections 4–11 say how, and sections 12–15 cover quality gates, order of work and open questions.

---

## 1. Goals and non-goals

### Goals

1. **Familiar behavior first.** Caret placement, selection, Enter/Backspace, slash commands, indentation, paste, drag and drop and undo matter as much as appearance. Section 3 lists the behaviors to match.
2. **Everything is a block.** Pages, databases, database records, paragraphs and toggles are all blocks in one tree, stored in one table.
3. **Writes cost what changed.** Editing one block writes one row. Inserting a block anywhere writes one row. Moving a page writes one row. No operation rewrites a whole page.
4. **Offline and private.** Reading and editing never need an account, a network connection or Notion. Opening a page never contacts the network. Web previews and video players load only after an explicit user action.
5. **Extensible block types.** New block types (page, database views, bookmarks, embeds, and later others) plug in through one registry without touching the storage engine (section 7).
6. **Readable schema.** The database schema lives in one TypeScript file and generated SQL migrations (section 5.2).
7. **No silent data loss.** Every acknowledged save survives a crash. Imports report anything they could not bring over.
8. **Release quality from the start.** Code is written to be published and to serve users:
   - every behavior has automated tests, and a change is done only when its tests pass;
   - schema changes are migrations that never lose data, tested from every earlier version;
   - the security boundaries (sandboxed renderer, validated bridge, no unasked network access) are never relaxed for convenience;
   - every dependency has a permissive or weak-copyleft license (MIT, Apache-2.0, BSD, ISC, MPL-2.0), so the code can be redistributed and reused freely; no GPL, AGPL or source-available packages;
   - documentation and code are in English; the repository holds no personal data, local paths or secrets;
   - errors are reported to the user in plain words, never swallowed.

### Non-goals for the first release

- Multi-device sync, collaboration, comments, permissions.
- Per-block edit history and a "blame" view (designed for later, see section 14.1).
- Board, Gallery, Calendar and Timeline views; relations, rollups and formulas.
- A browser build. The renderer may run in a browser during development, but the product is the desktop app. Whether a web version comes later is open (section 15).

---

## 2. Product scope

### 2.1 Core tier: first release, daily use

**Text and structure**
- Paragraph, headings 1–3 (heading 4 kept when imported), bulleted, numbered and to-do lists, toggle lists and toggle headings, nested to any depth.
- Bold, italic, underline, strikethrough, inline code, links, text and background colors.

**Editing**
- Separate text selection and block selection; multi-block copy, cut, paste, duplicate, delete and move.
- Slash menu with keyboard navigation; block handle menu with **Turn into**, **Duplicate**, **Delete**, **Colors**, **Copy link to block**, **Move to…**.
- Context-aware Enter, Shift+Enter, Backspace, Tab, Shift+Tab, arrows, undo and redo.
- Vietnamese input (Telex and VNI) without lost characters.

**Simple tables**
- Rich text and mentions in cells, multi-line cells, insert/delete/duplicate rows and columns, header row and column, column widths, rectangular paste from spreadsheets, web tables and Notion.

**Privacy on a shared computer**
- Optional password lock: the workspace is encrypted on disk and the app asks for the password at start; automatic lock after idle time, on sleep and with Ctrl+L (section 4.3).

**Pages and links**
- Pages nest inside pages and inside toggles. A page is a block: it can be dragged, cut, pasted, duplicated and deleted like any block.
- Sidebar page tree, full-page view and side peek, breadcrumbs, restored reading position.
- Tabs: each tab holds one view (a main page plus an optional side peek) with its own back/forward history; tabs survive restart.
- Stable links to pages and blocks (`mynote://workspace/<workspaceId>/block/<blockId>`), mentions that always show the current title, backlinks ("Linked from").
- Trash with restore; deleting a page block moves the page to the trash, and undo brings it back.

**Databases**
- Inserted with `/table view` or `/list view`. Each record is a page with its own body.
- Property types: title, text, number, date, select, multi-select, status, checkbox, URL.
- Table and List views over the same records; each view keeps its own filters, sorts, grouping (including by Status), visible properties, order and widths.

**Media**
- Images and files stored inside the workspace folder (paste, drop, `/image`, `/file`).
- Pasting a link offers **Mention** (highlighted: Enter applies it), **Embed video** (YouTube), **Bookmark** or **URL**; only then is a preview fetched, and its metadata, thumbnail and site icon are stored locally.

**Search, import, export, backup**
- Search page titles and block text as you type; Vietnamese accents optional.
- Structured paste from Notion; import of Notion HTML export, Markdown and CSV, with a report of everything not imported.
- Native export archive, Markdown export of a page, consistent backup and restore into a new folder.

**Safety**
- Autosave, save status in the UI, recovery after a crash, and timestamps on every block (`created_at`, `updated_at`).

### 2.2 Next tier: after the first release

- Quote, callout, divider, code block, table of contents (move earlier if imported content needs them).
- Board, Gallery and Calendar views; linked database views; columns layout.
- Relations and basic rollups; synced blocks.
- Local video, audio and PDF preview.
- Per-block history and blame view (section 14.1).
- Journal: weeks of days with real dates, the pages edited each day, a topic tree for blocks and pages anywhere, week, month, year and topic views (section 14.3).

### 2.3 On-demand tier: only if real usage needs it

- Full formula compatibility, automations, buttons, forms, charts, timeline, map, collaboration.
- AI access to the notes (section 14.4) and user-defined blocks (section 14.5). Both need research before their design is final.

Imported content of a type that is not editable yet is still kept: it shows as a read-only fallback block that preserves its source data. Deferring a feature never permits dropping content.

---

## 3. Behavior requirements

These come from a hands-on audit of Notion on November 14, 2026 (Windows, Chrome), recorded as direct observations. Where the audit could not conclude, the item is listed as **to verify**, not as a rule.

### 3.1 Editing and block identity

| # | Action | Required result |
|---|---|---|
| B1 | Enter in the middle of `AlphaBeta` | Two blocks, `Alpha` and `Beta`. The first keeps its ID; the second gets a new ID. |
| B2 | Backspace at the start of the second block | Merges into `AlphaBeta`, keeping the first block's ID. |
| B3 | Undo after the merge | Restores both blocks, including the second block's original ID. Redo merges again. |
| B4 | Shift+Enter in a paragraph | Soft line break inside the same block; same ID. |
| B5 | Typing `- ` at the start of a paragraph | Becomes a bullet; keeps the paragraph's ID. |
| B6 | Enter after a non-empty bullet | New bullet below. |
| B7 | Enter on an empty top-level bullet | Turns into a paragraph, keeping its ID. |
| B8 | Tab on a bullet | Becomes a child of the previous item (parent changes). Shift+Tab moves it back out, keeping its ID. |
| B9 | Slash command on an empty paragraph (e.g. `/heading 2`) | Creates a **new** block with a new ID. This is distinct from **Turn into** on an existing block, which keeps the ID. |
| B10 | Enter at the end of a heading | New plain paragraph below. |

### 3.2 Selection

| # | Action | Required result |
|---|---|---|
| S1 | Select five characters and copy | Clipboard holds exactly those five characters. |
| S2 | Escape, then Shift+Up | Selects the current block and the one above, as blocks. |
| S3 | Ctrl+D on selected blocks | Duplicates them with new IDs, in order. One undo removes all copies. |
| S4 | Arrow keys while blocks are selected | Move the block selection (into a toggle's next sibling, onto a whole table). |

MyNote's block selection is a set of blocks kept outside ProseMirror, in document order. It may skip blocks and hold blocks under different parents (in different columns too), but never a block together with a block inside it: the outer one carries its children, and a column is never selected (its blocks stand for it). Escape selects the block at the caret, or the blocks a text selection spans. The editor's container then takes the focus, so keys and clipboard events go to the selection rather than to the text.

With the mouse, as in Notion (from Notion's shortcut list and the user's own use):

- Selected blocks are drawn as a tint over each one, inset from its top and bottom so selected neighbours stay apart, in a layer of its own above the editor (not styles on BlockNote's DOM).
- A click on a block's handle (⋮⋮) selects that block and opens its menu; closing the menu leaves it selected. On a block already selected, the selection stays and the menu acts on all of it.
- A press where there is no text (the margins beside the text column, below the last block, the gap beside a short block or between columns) and a drag draw a box; every block whose own line (its content without its children) the box touches is selected while the mouse moves, the outermost when a block and its parent are both touched. The view scrolls near its top and bottom edges. A press and release without moving clears the selection, and inside the editor puts the caret there. Presses on text, controls, a database view or the column resizer keep their own meaning.
- With Shift held from the press, the blocks the box touches flip against the selection the drag started from (selected ones leave, the others join), recomputed as the box changes.
- Shift+click on a block extends from the selection's anchor to it (siblings give the run between; blocks at different levels give every visible block between, outer blocks carrying their children); Alt+Shift+click adds or removes one block, also while editing.

In block mode:

- Up and Down move through visible blocks. A selected toggle holds its children, so Down goes past them.
- Shift+Up and Shift+Down extend among siblings; past the first sibling, the parent becomes the selection.
- Ctrl+A selects every top-level block.
- Delete or Backspace removes the selection, also while a handle menu is open (the menu closes); nothing stays selected afterwards and the editor takes the focus back, so Ctrl+Z undoes it at once. Ctrl+D duplicates each run of neighbouring blocks after itself.
- Tab, Shift+Tab and Ctrl+Shift+Up/Down move each run of neighbouring blocks on its own; Ctrl+Shift+Left/Right moves blocks between columns.
- Ctrl+/ opens the handle menu of the first selected block. Every item of a handle menu opened on a selected block (Turn into, Colors, Duplicate, Delete, Move to) acts on the whole selection; Turn into skips blocks without text of their own, and Move to sends every block to the end of the chosen page in one worker call (`blocks.moveMany`).
- Ctrl+C, Ctrl+X and Ctrl+V use the in-app clipboard (§3.5); Ctrl+Z and Ctrl+Y undo and redo.
- Enter returns to editing at the end of the head block; typed characters are ignored.

Each command is one editor transaction, so one undo step. Keys pressed while an input method is composing are never taken, nor keys while a block menu is open. Blocks are dragged by their handle with mouse events (`selection/block-drag.ts`), not the browser's drag and drop: on Windows a native drag runs in the system's drag loop and the page gets no wheel events, so the wheel could not scroll while dragging. Dragging the handle of a selected block drags the whole selection, gathered above or below the block under the pointer (by which half of its own line the pointer is in) or in a column beside it, in document order, in one undo step. A faded copy follows the pointer and a line shows where the blocks will land; near the top or bottom of the view, and with the wheel, the view scrolls; Escape cancels.

### 3.3 Toggles, tables, mentions

| # | Action | Required result |
|---|---|---|
| T1 | Copy a closed toggle | Its children are copied too, even though they are hidden. |
| T2 | Copy a whole simple table | All rows, column settings and rich cell content come along. |
| T3 | Enter in a table cell | Moves to the cell below and selects it; does not add a line. |
| T4 | Shift+Enter in a table cell | New line inside the cell. |
| T5 | Tab / arrows in a table | Move to the neighboring cell and select it. Tab in the last cell and Enter in the last row stay put (no new row). |
| T6 | Link to a block pasted into a cell | Becomes a mention showing the block's text. |
| T7 | YouTube or web mention | Keeps URL, title, author/channel, provider, description, thumbnail and site icon as stored metadata. Readable offline. |

### 3.4 Pages and databases

| # | Action | Required result |
|---|---|---|
| D1 | `/table` vs `/table view` | Two different things: a simple table vs a database with records. |
| D2 | Switch a view Table → List → Table | Filters, sorts and grouping survive the layout change. |
| D3 | Change a record's Status in a grouped view | The same record moves to the new group; its page body is untouched. |
| D4 | Filter out records | Records are hidden, never deleted. Clearing the filter shows them again. |
| D5 | Page inside a record inside a database inside a page | Allowed (pages nest without limit). |

### 3.5 Clipboard rules

Notion puts these formats on the clipboard: `text/_notion-text-production` (rich text and selection range), `text/_notion-blocks-v3-production` (blocks, sometimes with their subtree), `text/_notion-page-source-production`, plus `text/html` and `text/plain`. These are internal, versioned formats with no stability guarantee.

- A text selection and a block selection produce different payloads; handle both.
- `blockSubtree` is optional. A block may arrive without its children; check, and report missing children.
- Copying a database puts only its block ID on the clipboard: no schema, views or records. Never present that as an imported database; insert a labeled placeholder and report it.
- Prefer the structured payload, then sanitized HTML, then plain text.
- One paste is one transaction and one undo step.
- Ordinary paste always creates new IDs and remaps links between the pasted blocks. Migration mode (explicit) derives stable IDs from the source so separate pastes reconnect.
  - MyNote turns migration paste on and off from the slash menu; a bar above the editor shows while it is on (in memory only).
  - The ID is a SHA-256 of `(source system, source workspace, source ID)` shaped as a version 8 UUID.
  - If that ID is already taken, in the store or the editor, the block gets a random ID instead, so an earlier migrated copy is never overwritten.
  - Mentions of blocks outside the paste point at their derived ID. From Notion that is always the case, so the link reconnects once its target is pasted. From MyNote itself it happens only when the target was migrated already; otherwise the original still works.
- **In-app clipboard (P4.6).**
  - **What is copied.** `application/x-mynote-blocks+json` (blocks in stored form, the workspace ID, a copy ID and whether it was a cut), plus HTML and Markdown from BlockNote for other apps. A text selection inside one block stays BlockNote's own (S1). A text selection that holds a page block is copied as blocks, because a page travels by ID only. **One image block** (clicked, or selected as a block) is copied as blocks too, and then the main process replaces the clipboard with the picture as PNG and the payload as a web custom format (`web application/x-mynote-blocks+json`), with no text, which other apps would paste instead of the picture (`clipboard.copyImageBlock`). A format written from the main process never reaches a paste event's `clipboardData`, so a paste holding one file asks the main process for it (`clipboard.readBlocks`) and pastes the block, caption and width kept, when it is there. An image Electron cannot read (GIF, WebP, AVIF) keeps the ordinary copy.
  - **Ordinary blocks** get new IDs and remapped internal links (A07). They are inserted in one transaction, so one undo removes them.
  - **Pages** go through the worker after the ordinary blocks are inserted, and arrive as patches outside that undo step. A copy becomes a copy of the page at that place with the same title. The first paste of a cut moves the page with its ID (`blocks.move` with `revive`), so a cut page leaves the trash.
  - **From another workspace**, a paste leaves its pages out and turns links to its blocks into text.
- **Precedence of a paste:**
  1. MyNote's own format.
  2. Notion's formats (§11.1).
  3. With the caret in a table cell, a cell range from HTML or tab-separated text.
  4. A `mynote://` link (§9.1).
  5. BlockNote's HTML or plain text. BlockNote clears block IDs on paste, so its HTML never reuses an ID.
- **Page blocks without a page.** A page block with an ID the editor does not know (from BlockNote HTML, or a duplicate ID that BlockNote renamed) is taken out again, outside undo history.
- A URL to an image or file is not a downloaded asset; report it as missing until stored locally.

### 3.6 Acceptance scenarios

These are the release checks (automated where possible, manual on Windows otherwise).

- **A01** Split `AlphaBeta` with Enter, merge with Backspace; undo/redo keep content and ID mapping (B1–B3).
- **A02** Shift+Enter in a paragraph creates no new block (B4).
- **A03** Heading via slash, Enter exits to a paragraph; compared separately with Turn into (B9, B10).
- **A04** `- ` makes a bullet; Enter continues; Enter on empty exits; Tab/Shift+Tab change structure and keep IDs (B5–B8).
- **A05** Copy of five characters is exact; Escape/Shift+Up select two blocks; duplicate keeps order with new IDs; one undo (S1–S3).
- **A06** Closed toggle copies its children; paste rebuilds the tree; missing children are reported (T1).
- **A07** Copy a toggle and a table linking to it in one go; after paste the link points to the new toggle.
- **A08** Copy the toggle, then the table separately; migration mode reconnects them without overwriting other copies.
- **A09** Table keys, last cell, multi-line cells, resize and range paste behave as in 3.3 (T2–T5).
- **A10** YouTube mention keeps its metadata; readable offline (T7).
- **A11** A database clipboard with only an ID is reported as incomplete, never as success.
- **A12** Table and List share records; Status change regroups; filter hides without deleting; switching layout keeps the page body (D2–D4).
- **A13** Rename or move a block or page: links keep working. Trash/restore keep IDs. Closing side peek keeps the reading position.
- **A14** Telex and VNI typing, accents during composition, undo, Enter and slash lose no characters.
- **A15** Drag one or several blocks into and out of toggles: tree, order and a single undo step are preserved; dropping a page inside itself is refused.
- **A16** Pasting hundreds of blocks reports missing data, stores assets locally, and survives reload and a crash once saved.
- **A17** Real Ctrl+C in Notion → Ctrl+V in MyNote on Windows: record the formats received and whether the event is trusted.
- **A18** Open three tabs (one with a side peek), type in each, switch with Ctrl+Tab, restart: every tab returns with its page, side peek, scroll position and back/forward history, and no edit is lost. Trashing a page open in an inactive tab shows the notice when that tab is opened.
- **A19** Turn the password lock on, type, wait for the idle lock: the password screen shows, nothing typed is lost, and the database file, assets and a backup cannot be read without the password; change the password, then open with the recovery key; turn the lock off and the content is unchanged (§4.3).

### 3.7 To verify before encoding as rules

Real Windows clipboard between apps; Telex/VNI composition; dragging several blocks with drop indicator and autoscroll; Tab inside tables; Ctrl+Alt+2 style shortcuts; Turn into round-trips across many types; Backspace at heading/list/toggle boundaries and mixed text+block deletions; caret after undo; copying pages with unloaded children, multi-view and linked databases, synced blocks; pasting from Excel/Word; very long pages and virtualized rendering.

---

## 4. Architecture

### 4.1 Processes

```
┌──────────────────────── Electron app ────────────────────────┐
│ Main process                                                  │
│  - windows, menus, single-instance lock, deep links           │
│  - asset protocol (mynote-asset://), native dialogs           │
│  - preview fetcher (explicit user action only)                │
│        │ starts                                               │
│        ▼                                                      │
│ Data worker (worker_threads)                                  │
│  - owns the SQLite connection (Drizzle; encrypted if locked)  │
│  - block store, search, import, export, backup                │
│        ▲ request / response (structured clone)                │
│        │                                                      │
│ Preload bridge: named, validated operations only              │
│        ▲                                                      │
│ Renderer (sandboxed): React + BlockNote editor, sidebar,      │
│   database views, search UI                                   │
└───────────────────────────────────────────────────────────────┘
```

- SQLite calls are synchronous, so they run in a **worker thread**, never on the main process event loop and never in the renderer.
- The renderer has `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. It sees only a narrow preload API: `call(op, payload)` for a fixed list of named operations (e.g. `blocks.applyChanges`, `blocks.loadTree`, `search.query`), refused in the preload when the name is not on the list, with every payload validated in the main process before it reaches the worker. The main process answers a few operations itself: recovery files, `ui-state.json`, the clipboard for **Copy link to block**, deep-link readiness, file dialogs (`/image`, `/file`, **Save a copy…**), **Show in folder**, **Copy image**, link previews, the video player and opening web links. A few worker operations are only for the main process (the asset protocol's lookup, importing a chosen file, storing a preview image): they are not on the preload's list and have no payload schema, so the renderer cannot reach them.
- The app has no application menu, so menu accelerators (Ctrl+W closes the window, Ctrl+R reloads) cannot take keys the tab strip uses (§9.2).
- External navigation, new windows, permissions and remote requests are blocked for the app's own page. The development server origin is allowed only in unpackaged builds. The app itself makes no remote requests except link previews (§10) and translation the person asks for (§14.6), and spellcheck never downloads a dictionary (§9.4); **web tabs** (§10, PLAN P12.2) are a separate, isolated session that loads only the addresses the person opens, and `url-policy.ts` keeps guarding the app's own session.
- One process **writes** a workspace at a time: the app holds the single-instance lock and a lock file in the workspace folder. Other processes (scripts, the future read-only MCP server in section 14.4) may open the database **read-only**; WAL gives them a consistent snapshot while the app writes. They never write, migrate or checkpoint.

### 4.2 Repository layout

```
my-note/
  apps/desktop/
    src/main/          lifecycle, windows, bridge registration, asset protocol, previews
    src/preload/       contextBridge API
    src/worker/        data worker entry: routes requests to packages/store
    src/renderer/
      styles/          design tokens (light and dark) and base styles
      ui/              presentational building blocks: menu, popover, dialog styles, input islands
      services/        non-visual modules: bridge calls, workspace, navigation, notices, page actions
      shell/           window frame: sidebar, tabs, view bar, side peek, notices
      page/            one page in a view: header, title, backlinks, icon picker
      dialogs/         search, page picker, trash, paste report (each with its own store)
      editor/          BlockNote setup and menus; saving/, clipboard/, selection/
      blocks/          one folder per custom block type (editor side, section 7), databases included
  packages/
    model/             block type registry core: types, zod schemas, codecs, ordering
    store/             Drizzle schema, migrations, block store, search, backup
    import/            Notion clipboard, Notion HTML export, Markdown, CSV, archive
  tests/
    unit/  integration/  e2e/  manual/
  docs/
    ARCHITECTURE.md    this document
```

Rules:
- `packages/model` has no React and no SQLite.
- `packages/store` has no React and no Electron imports. Its read functions (load a subtree, search, outline, Markdown through the registry) form a **read API** that another process can reuse without the app (section 14.4).
- The renderer imports only types from `packages/store`.
- Renderer folders import one way: nothing imports `shell/` except the entry; only `shell/` imports `page/`; `ui/` imports nothing from the app; `services/` imports no components and, of the editor, only `editor/saving/` (docs/UI-REDESIGN.md §2.3).
- These boundaries are checked by lint rules, not by convention.


### 4.3 Data protection: password lock and encryption

A lock screen alone protects nothing: anyone who can reach the computer can copy `mynote.sqlite` and read it with any SQLite tool, or edit the app to skip the screen. So the password lock **encrypts the data on disk**, and the password is what decrypts it.

**Off by default; when turned on:**
- The database is encrypted with **SQLite3 Multiple Ciphers** (through `better-sqlite3-multiple-ciphers`, section 5.1). The full-text index lives inside the same encrypted file, so search keeps working.
- Asset files are encrypted with the same data key (authenticated encryption, AES-256-GCM); the asset protocol decrypts while serving. File names become a keyed hash of the content, so identical files are still stored once without exposing their plain hash.
- Backups made while locked are encrypted too. Archives are not (they exist to be read elsewhere); exporting one with the lock on warns first.
- The app starts on a **password screen**. Without the right password nothing can be read, by the app or by anyone else.

**Keys.** A random **data key** encrypts the data. The password never encrypts data directly: it is stretched with a slow key-derivation function (scrypt or Argon2id) into a **wrapping key** that encrypts the data key. The workspace stores only the salt, the KDF parameters and the wrapped data key; never the password.
- **Turn on**: create a data key, encrypt the database (`rekey`) and the assets once, with a progress bar; nothing is deleted until the encrypted copy is verified.
- **Change password**: re-wrap the data key with the new password. Instant; the data is not re-encrypted.
- **Turn off**: after the password and a warning, decrypt the database and assets back to plain files.
- **Recovery key**: shown once when the lock is turned on (to print or store elsewhere), and the user must confirm it was kept. It wraps the same data key. Without the password and the recovery key the data is lost; the app says so plainly.

**Locking.**
- Automatic lock after a chosen idle time (default 15 minutes), when the computer sleeps or the session is locked, and with **Lock now** (Ctrl+L).
- Locking flushes the save queues, closes the database, and drops the data key from memory in the worker and the main process; editors and caches in the renderer are cleared, and the window shows the password screen. Unlocking reopens the tabs as they were (section 9.2).
- Repeated wrong passwords add a growing delay.
- Optional later: unlock with Windows Hello, by keeping the data key wrapped by the operating system (DPAPI) next to the password-wrapped copy.

**Several people on one computer.** No user accounts inside one workspace. Each person uses their own workspace folder with its own password; the password screen lists known workspaces, and another workspace folder can be opened from there. Separate Windows accounts give the same separation without any setting. Sharing pages between people is collaboration, out of scope (section 1).

**Effect on other parts.**
- Other processes cannot read a locked workspace (4.1): the read-only MCP server (14.4) must ask the running, unlocked app, or is unavailable while locked.
- Encryption is per workspace and transparent to the block store: no table or query changes.

**As built (P9).**
- **Key file.** `mynote.keys.json` beside the database: format, version, a key ID (HKDF of the data key, so a backup and a workspace can be matched without revealing the key), and two wrappings of the 32-byte data key, one by the password and one by the recovery key. Each wrapping is scrypt (N = 2^17, r = 8, p = 1, 16-byte salt; the parameters are stored and bounded when read) then AES-256-GCM with a purpose string as additional data. Passwords are compared in Unicode NFC. A password must have at least 8 characters.
- **Derived keys.** HKDF-SHA256 from the data key, one per purpose: the database key (SQLite3 Multiple Ciphers, ChaCha20), the asset cipher key, the asset name key, and the recovery-file key. The data key itself is wiped once the derived keys exist.
- **Recovery key.** 24 characters from 32 without look-alikes (no I, O, 0, 1), 120 bits, shown in six groups of four. Typed in any case, with or without dashes. Turning the lock on shows it once, with Copy and Save as a text file, and goes on only after the person ticks that it is kept and types its last group.
- **Asset files.** `MNE1`, a 12-byte nonce, the AES-256-GCM ciphertext and its tag, with the plain SHA-256 as additional data. The file is named by HMAC-SHA256 of the plain hash, so identical files are still stored once. Every read decrypts and checks the hash; the asset protocol serves the decrypted bytes from memory with `Cache-Control: no-store`. **Show in folder** is refused while encrypted (Save a copy… writes the plain file); **Copy image** works, as it puts the picture on the clipboard, not on disk.
- **Turning on** runs in the worker: every file gets an encrypted copy (checked), the key file is written as `mynote.keys.json.pending`, the database is encrypted in place with `rekey` (WAL checkpointed before and after), a second connection must open it with the key and pass `quick_check`, then the key file takes its name and the plain copies are removed. A failure before the database changed undoes everything. **Turning off** is the same in reverse after the password: plain copies, `rekey` to none, check, then the key file and the encrypted copies are removed. At every open, `settlePasswordLock` finishes or undoes an interrupted change (a plain database never keeps a key file; an encrypted one adopts a pending key file), and `sweepAssetFiles` removes stale copies of files.
- **Change password** and **new recovery key** wrap the same data key again and replace the key file atomically; nothing is re-encrypted. The recovery key can also set a new password, from the password screen.
- **Locking.** The main process locks after the chosen idle time (1, 5, 15, 30 or 60 minutes, default 15, or never; measured as the computer's idle time), on `suspend` and `lock-screen` (a setting, on by default), and on **Lock now** (Ctrl+L, the workspace menu, Settings). It saves the window's edits, has the worker checkpoint and close the database and drop its keys, forgets the recovery-file key, clears the web cache and reloads the window. The renderer starts by asking `lock.status`: a locked workspace shows only the password screen, with the workspace picker; nothing else is loaded until it unlocks, and then the tabs come back from `ui-state.json`.
- **Wrong passwords.** Two are free; from the third, each try waits 2 s, doubling up to 60 s. The main process enforces it (the renderer only shows the countdown); it covers the recovery key too and is kept in memory. scrypt is the defence against guessing from a copied folder.
- **Recovery files** (§8.4) are sealed with AES-256-GCM under the recovery-file key while an encrypted workspace is unlocked; turning the lock on seals existing ones, turning it off opens them.
- **Backups** (§11.4) of an encrypted workspace stay encrypted: the `VACUUM INTO` copy keeps the key, the files keep their encryption and names, and the key file is listed in `backup.json` (`encrypted: true`). A restore with the same data key needs nothing and gives the new workspace the current key file (today's password opens it); another backup asks for its password or recovery key. Every file must decrypt before the restore is accepted.
- **Archives** (§11.3) are for reading the notes elsewhere, so they are not encrypted; with the lock on, Export everything first warns that the file will be readable without the password and points to Back up now.

---

## 5. Technology choices

### 5.1 Stack

| Area | Choice | Notes |
|---|---|---|
| Shell | Electron (current stable) | Native modules use Node-API prebuilds where available, otherwise electron-builder rebuilds them. |
| Build | electron-vite, pnpm workspaces | |
| UI | React 19, TypeScript, CSS Modules | |
| Editor | BlockNote (`@blocknote/core`, `@blocknote/react`, `@blocknote/mantine`), exact version pinned | MPL-2.0. Do not use `@blocknote/xl-*` packages (GPL/commercial). Patch with `pnpm patch` only when the extension API cannot express a behavior; every patch documented with a regression test. |
| Database | SQLite through `better-sqlite3-multiple-ciphers` (SQLite3 Multiple Ciphers; MIT) | Chosen because the password lock needs encryption (4.3) and Node's built-in `node:sqlite` has none. The same driver opens plain and encrypted workspaces. WAL, FTS5, `VACUUM INTO` and key/rekey are confirmed in the Electron build at bootstrap (P1.6). |
| ORM | Drizzle ORM + drizzle-kit | Section 5.2. |
| Ordering keys | `fractional-indexing` | Section 6.4. |
| Validation | zod | Block props/content schemas, IPC payloads. |
| Database views | TanStack Table v8 (`@tanstack/react-table`; MIT) | Columns and resizing in the Table layout. MyNote owns cell editors; filters, sorts, grouping and paging run in the worker (§6.7). v8 rather than the newer v9: its API is the long-stable one. |
| Tests | Vitest, Playwright (Electron) | Section 12. |
| Packaging | electron-builder | Registers the `mynote://` protocol at install time only. |

### 5.2 ORM decision: Drizzle, not Prisma

The goal is a schema file that is easy to read, without giving up speed or SQLite features MyNote needs (recursive queries, FTS5, triggers, partial indexes).

| | Drizzle | Prisma 7 | Raw SQL only |
|---|---|---|---|
| Schema readable as a file | `schema.ts` (TypeScript) | `schema.prisma` (own language) | SQL migration files only |
| Migrations | drizzle-kit generates plain SQL files you can read and edit; custom SQL migrations supported | Generated SQL migrations | Hand-written |
| SQLite driver in Electron | `drizzle-orm/better-sqlite3` over `better-sqlite3-multiple-ciphers` (a drop-in fork of better-sqlite3) | Requires a driver adapter; SQLite goes through `@prisma/adapter-better-sqlite3` (native module, must be rebuilt for Electron) or libSQL | The driver directly |
| FTS5 virtual tables, triggers | Not in the schema DSL; hand-written custom migration | Not expressible in the schema; raw SQL | Yes |
| Recursive CTE (load a page tree) | `sql` template inside Drizzle | `$queryRaw`; TypedSQL is not supported with the better-sqlite3 adapter | Yes |
| Runtime overhead | Thin query builder over prepared statements | Larger client and query compiler layer | None |
| Extra build step | None at runtime | `prisma generate` | None |

**Decision: Drizzle.** It gives the readable schema file (and drizzle-kit's SQL migrations and Studio for browsing data) with the least runtime cost, and its better-sqlite3 driver works with the encrypting fork of better-sqlite3 (4.3). Prisma would add a code generator, a native SQLite driver, and still require raw SQL for the queries that matter most here.

**How it is used:**
- `packages/store/src/schema.ts` defines every ordinary table (section 6.10 shows it).
- drizzle-kit generates migrations into `packages/store/migrations/`. FTS5 tables and triggers go into a **custom** migration written by hand (drizzle-kit cannot model virtual tables). Each statement inside a trigger body must stay intact, so trigger migrations use explicit statement breakpoints and are covered by a migration test.
- Hot paths (applying block changes, loading a page) use prepared statements; the recursive page load is a `sql` template.

**Performance gate (phase P2 in PLAN.md):** benchmark three operations with Drizzle and with raw prepared statements on the same data, unencrypted and encrypted: apply one block update, load a 2,000-block page, list 1,000 pages. If Drizzle is slower than raw by more than 1.5× *and* the result misses the budget in section 12.2, that path switches to raw SQL; the schema file stays.

**Gate result (P2.14, 2026-12-07):** Drizzle stays on every path. On the user's machine Drizzle was at most 2.3× slower than raw prepared statements (applying one block on an encrypted workspace: 1.3 ms vs 0.6 ms), but every operation met its budget with a wide margin, so the rule does not switch any path to raw SQL. Measurements are in PLAN.md (P2 Evidence).

**To confirm at bootstrap (P1.6):** `better-sqlite3-multiple-ciphers` loads in the Electron build (prebuild or rebuild); FTS5 is compiled in; WAL, `VACUUM INTO` and the online backup work on an encrypted database; `key`/`rekey` turn encryption on, change it and turn it off, including whether `rekey` works in WAL mode (if not, turning the lock on or off leaves WAL for the rekey and returns to it afterwards); the encryption overhead on the P2 benchmarks; exact Drizzle and drizzle-kit versions and running migrations at app start with this driver. If the encrypting driver is a blocker, stop and revisit 4.3 before P2: the lock is not shipped as a screen without encryption.

---

## 6. Data model

### 6.1 Principles

1. **One table holds every block.** A page is a row with `type = 'page'`. A database is a row with `type = 'database'`. A record is a page row whose parent is a database. A paragraph is a row whose parent is a page, a toggle, or another block.
2. **The tree is parent pointers plus ordering keys.** Each row knows its parent and its position among siblings. No row stores the list of its children.
3. **Each row is the only copy of its data.** No other table stores a block's content. Search and link tables are indexes kept in step per row and rebuildable.
4. **Writes are per block.** The editor reports which blocks changed; only those rows are written.
5. **IDs are permanent.** Rename, move, reorder, Turn into and trash/restore keep the ID. Duplicate and paste create new IDs.

### 6.2 The `blocks` table

| Column | Type | Meaning |
|---|---|---|
| `seq` | INTEGER PRIMARY KEY | Stable row number, used only by the full-text index (an explicit integer key so `VACUUM` cannot renumber it). |
| `id` | TEXT, unique, not null | Block ID (UUID). Everything else refers to blocks by this. |
| `type` | TEXT, not null | Block type from the registry (`paragraph`, `toggle`, `page`, `database`, …). |
| `parent_id` | TEXT, references `blocks.id` | Parent block. Null only for the workspace root. |
| `sort_key` | TEXT, not null | Position among siblings (section 6.4). |
| `content` | TEXT (JSON), nullable | The block's own editable content: rich text for text blocks, the grid for a simple table, null for blocks without inline content. Never contains children. |
| `props` | TEXT (JSON), not null, default `{}` | Type-specific properties: heading level, color, checked state, page title and icon, database schema and views, record values, asset ID… |
| `text` | TEXT, not null, default `''` | Plain text of the block (page title for pages), written by the codec on every content change. Used for search, link labels and backlink snippets. |
| `search_text` | TEXT, not null, default `''` | `text` in NFC with Vietnamese `đ/Đ` folded to `d/D` (the folded index removes the other diacritics), then, one per line, terms the block is found by without showing them: the address of every web mention in its content (`blockSearchText`), so pasting the link a mention was made from finds it. Search checks a candidate against its text followed by those terms; the snippet is cut from the text alone. Rows written by an earlier version of this rule are rewritten once at open (`meta.search_text_version`, 3 since the addresses). |
| `created_at` | INTEGER (ms) | When the block was created (or the source's creation time on import). |
| `updated_at` | INTEGER (ms) | When the block's content last changed (section 6.8). |
| `deleted_at` | INTEGER (ms), nullable | Set when the block is deleted (soft delete, section 6.6). |

Indexes:
- `(parent_id, sort_key)` for loading children in order.
- `(type)` partial index where `type IN ('page','database')` for the sidebar and database lookups.
- `(deleted_at)` partial index where `deleted_at IS NOT NULL` for the trash.

Ordering ties (two siblings with the same key, possible after restore) are broken by `id`, so there is no unique constraint on `(parent_id, sort_key)`.

### 6.3 What goes where, per block kind

| Block | `content` | `props` (examples) | Children (rows with `parent_id` = this block) |
|---|---|---|---|
| Paragraph, heading, list item, to-do | Rich text array | `{ level, color, checked }` | Nested blocks |
| Toggle list / toggle heading | Rich text | `{ level, color, open }` (`open` is UI state, 6.8) | Hidden content of the toggle |
| Simple table | Grid: columns (id, width), rows (id), cells (id, rich text), header flags | `{ color }` | None (rows and cells live in `content`) |
| Page | null | `{ title, icon, aiExcluded?, layout?, locked? }` | The page's body |
| Database | null | `{ title, properties[], views[] }` | Its records (page rows) |
| Record | null | `{ title, icon, values: { [propertyId]: value } }` | The record's body |
| Image / file | null | `{ assetId, name, caption }` | None |
| Bookmark / embed | null | `{ url, title, description, provider, thumbnailAssetId }` | None |
| Fallback (unsupported import) | null | `{ sourceSystem, sourceType, source }` | Preserved children |
| Workspace root (one per workspace) | null | `{}` | Top-level pages |

Rich text is an array of inline items:

```ts
type Inline =
  | { type: 'text'; text: string; styles: TextStyles }               // bold, italic, underline, strike, code, color
  | { type: 'link'; href: string; content: TextInline[] }             // styled text only: a mention inside a link has no meaning
  | { type: 'mention'; targetId: string }                             // page or block; label resolved at render time
  | { type: 'webMention'; url: string; title: string; author?: string; provider?: string; description?: string; thumbnailAssetId?: string; iconAssetId?: string }
  | { type: 'equation'; expression: string };                       // inline equation: TeX source (P11.5)
```

Mentions store only the target ID; the label is looked up when rendering, so renames show up everywhere and a deleted target can be shown struck through.

Only values that differ from the defaults are stored: no `false` styles, no `default` colors, no left alignment. BlockNote keeps a toggle's open/closed state outside the document (in its own per-browser store), so the renderer writes the stored `open` prop into that store before loading a page and adds it back to `props` when saving.

`aiExcluded` on a page hides the page and everything under it from AI tools and from any index built for them (section 14.4). It is part of the schema from the start so that pages holding secrets are marked before any AI feature exists.

`locked: true` on a page (P13.10) is Notion's Lock page: a guard against changing a page by accident, not a permission. It is set and cleared by `pages.update` from the page menu or the bar's Locked button, like `layout` it never moves "edited", it travels with the page (a duplicate is locked too), and `blocks.resolve` reports it so every view of the page follows at once. Only pages lock; databases and records do not. The store does not refuse writes under a locked page: the lock lives in the page's editor (`editor/page-lock.ts`). Its ProseMirror plugin turns `editable` off (no caret; the browser types nothing) and refuses every transaction that changes the document, unless it is kept out of undo history (store patches, so the page still follows changes made elsewhere); a capture-phase guard on the editor's container stops typing in inputs inside blocks (captions), paste, cut, drops and checkboxes; block selection keeps moving, copying and its menu but ignores the keys that edit; blocks are not dragged; the handle menu holds only Copy link to block; the title and icon are read-only; the formatting toolbar, slash menu, table handles, code language and Wrap, callout icons, column and image resizing are off. BlockNote reads its `isEditable` from ProseMirror's view and hides its side menu (the handle) when it is off, so on a locked page's editor `isEditable` is made to read true (`canEdit` gives the real answer for MyNote's own controls). Text can still be selected, copied, translated and collected (§14.6): collecting writes terms and their sources, never the page. Database views inside a locked page keep working: their records are pages of their own. Rename, move, trash and topics from outside the editor still work, as in Notion's sidebar.

Every `content` and `props` value is validated by the type's zod schema on write (section 7.2). Content has a format version in the registry so it can be migrated later.

### 6.4 Ordering with fractional keys

Sibling order uses string keys from the `fractional-indexing` library: `generateKeyBetween(before, after)` returns a key that sorts between two neighbors (`null` for "start" or "end"); `generateNKeysBetween` makes several at once for bulk inserts and paste.

- Inserting anywhere writes **one** row; no sibling is renumbered.
- Moving a block (or a whole page subtree) changes its `parent_id` and `sort_key` only.
- Keys only grow in length after very many inserts at the same spot; a maintenance step may rebalance a parent's children (rare, one transaction).
- The renderer keeps a map of loaded `id → sort_key` so it can compute new keys locally from the editor's sibling order (section 8.2).

### 6.5 Pages and the tree

- The **workspace root** is a block of type `workspace`. Top-level pages are its children; the sidebar lists them in key order.
- A page row is at the same time **the page** (title, icon, body) and **the page block inside its parent** (its `parent_id` and `sort_key` place it there). When the parent page is open, the editor shows a `page` block with that ID.
- **Placement vs content.** The parent page's editor owns a child page's placement (`parent_id`, `sort_key`). The child page's own header owns its title and icon. Saving the parent never writes the child's title, so the two cannot overwrite each other.
- Pages may sit at the top level of a page, inside toggles, in columns, and inside databases (as records). The registry decides which block types may contain pages (section 7.2); a page dropped where it is not allowed moves out to just after that block in the same transaction. In the editor this is a ProseMirror plugin that appends the fix to the transaction that caused it, so it shares that undo step. It covers drag and drop, Tab, Ctrl+Shift+arrows and Turn into. The page goes after the outermost ancestor that may not hold it.
- **The page a block belongs to** is its nearest ancestor of type `page` (database records are pages too). It is computed with a short recursive query when needed (search results, backlinks), not stored, so moving a toggle with 100 children to another page still writes one row.
- **Cycles are refused.** Before a move, the worker walks the new parent's ancestors; if the moved block is among them, the move fails.

### 6.6 Deleting, trash, restore

- **Every delete is a soft delete.** The deleted block gets `deleted_at`; its descendants are untouched and are hidden because an ancestor is deleted.
  - Undo after a delete re-inserts the same IDs, which simply clears `deleted_at`.
  - A page deleted inside its parent is in the **trash**. Restoring clears `deleted_at`; it reappears where it was. If its old container was deleted too, it is restored to the end of the nearest live page above it.
- **The trash list** shows deleted pages whose ancestors are all live (the page the user deleted, not each subpage).
- **Restore** applies to pages (what the trash lists); ordinary blocks come back through undo in their editor.
- **Purge.** Emptying the trash, or soft-deleted ordinary blocks older than 30 days (purged when the workspace opens), are deleted for real, deepest first, in one transaction. Purged IDs are gone; links to them show as missing. A page inside an expired ordinary block is not purged with it: it moves to the end of the nearest live page above and into the trash, so a page is only ever deleted for good from the trash.

### 6.7 Databases and records

- A database is a `database` block. Its `props` hold:
  - `properties`: list of `{ id, name, type, options? }`. Option lists carry IDs, names and colors; Status options also carry their group (To-do, In progress, Complete).
  - `views`: list of `{ id, name, layout: 'table' | 'list', filters, sorts, groupBy, columns: [{ propertyId, visible, width }] }`.
  - Everything is keyed by property and option IDs, never by names.
- Records are `page` blocks whose `parent_id` is the database. Their values live in `props.values`. Their bodies are their children, like any page.
- Adding a record writes one row. Editing a paragraph on the page that contains the database writes nothing in the database.
- **Querying a view** runs in the worker: load the records (`parent_id = database`, not deleted), apply filters (all must match), then sorts, then grouping, then the requested page of results. Rules:
  - Text matches ignore case and Vietnamese accents.
  - Empty values (none, blank text, no options) sort last in both directions; a checkbox is never empty.
  - Dates are calendar days `YYYY-MM-DD`, without time zone, compared as days.
  - Multi-select filters are "contains" / "does not contain"; select and status sort and group in option order.
  - An unfinished filter hides nothing.
- New records get the values of the group and filters they were created under.

Decided in P5 (2026-12-07):

- **Property types**: `title` (exactly one per database; the value is the record's own `title` prop, so renaming a record is renaming a page), `text`, `number`, `select`, `multiSelect`, `status`, `date`, `checkbox`, `url`. Values in `props.values`: text and URL as strings, numbers, an option ID (select, status), a list of option IDs (multi-select), `YYYY-MM-DD`, and `true` for a checked box. Empty values are not stored.
- **Schema changes write one row** (the database block). Record values are never rewritten: they are read under the property's current type, leniently (an option ID reads as its name under Text, a numeric string as a number under Number; anything else reads as empty). Options are kept when a property changes to a type without options, so changing back restores the values. A schema change drops the filters that no longer apply to the new type, and the grouping when the new type cannot be grouped. Deleting an option drops filters that name it.
- **Writes are checked strictly** against the schema: unknown properties, options that do not exist, invalid days and non-finite numbers are refused.
- **Views**: `columns` gives each view its own property order, visibility and widths; properties a view does not list show at its end. `title` and `properties` are content props (`updated_at` moves); views, filters, sorts and widths are settings. The database block's props are checked as a whole: one title property, unique IDs, columns, filters, sorts and grouping that name existing properties, operators valid for their type, grouping by select, status or checkbox only, every Status option in a group.
- **Filter operators**: text, title and URL: contains, does not contain, is, is not, is empty, is not empty. Number: = ≠ > ≥ < ≤, empty, not empty. Select and status: is, is not, empty, not empty. Multi-select: contains, does not contain, empty, not empty. Date: is, before, after, on or before, on or after, empty, not empty. Checkbox: is.
- **Sorting and groups**: text compares with a Vietnamese collator, case- and accent-insensitive, numbers inside text in numeric order. With no sorts, records keep their manual order (sort key, then ID). Groups follow option order with the empty group last; every option is listed even with no records, so a record can be added to an empty group; checkbox groups are Unchecked, then Checked.
- **Paging**: one query returns the total, the group counts and the first `limit` records (50 by default, at most 10,000). **Load more** raises the limit by 50 and asks again from the start, so the view never shows a stale mix after a change.
- **Where the code lives**: schema, values, query and schema-editing helpers are pure functions in `packages/model/src/database/`; the worker runs `queryRecords` over the live records it loads; the renderer edits the schema with the same helpers and sends the whole `properties` and `views` lists in one write.
- **A record** opens in the side peek (or a tab) as a page, with its properties above the body. The breadcrumb lists the database between the page and the record; it opens the page at the database.
- **The database block in the editor** is deleted, cut, copied and duplicated like a page block: placement only, moved or copied by ID in the worker (`pages.duplicate` copies the database with its records and their bodies; `blocks.move` with `revive` brings back a cut one). Deleting it is an ordinary soft delete that undo reverses; it is not listed in the trash. When it is purged after 30 days (§6.6), its records are pages under a deleted block, so they move to the page above and into the trash rather than being lost.
- **Linked views (Next tier)** become a separate block type `database_view` with `props: { databaseId, viewId }`, so one database can be shown on many pages. The design already allows it because records hang off the database, not off the page.

### 6.8 Timestamps

- `created_at` is set once, on first insert. Imports use the source's creation time when the source provides it; otherwise the import time. From a Notion export that means pages and database records (their "Created time" when the database has one); other blocks take the import time, because neither the export nor the Notion connector's page reads carry per-block times (settled in P8, §15.5).
- `updated_at` changes when the block's **content** changes: `content`, or a prop the registry marks as content (text color, checked, heading level, title, record values, database schema).
- It does **not** change for: moves (placement only), UI state props (a toggle being open, a view's column width), or changes to children.
- Split (Enter) gives the second half a new block with a new `created_at`; merge keeps the first block. This follows the ID rules in section 3.1.

### 6.9 Links, search, assets, provenance

**`block_links`** (`source_id`, `target_id`, primary key on both, index on `target_id`)
- Rebuilt for **one block** whenever that block's content changes: the codec extracts `mention` targets from its rich text (and table cells).
- Backlinks of a page = links whose target is the page or any live block inside it, from live source blocks on other pages.
- Resolving a link: look up `target_id` in `blocks`; if missing, show "missing"; if deleted or under a deleted page, show "in trash".

**Full-text search**
- Two FTS5 tables with external content on `blocks(search_text)`, keyed by `seq`, both with prefix indexes for 1 to 6 characters: `blocks_fts` (tokenizer `unicode61 remove_diacritics 2`, accents removed) and `blocks_fts_exact` (`remove_diacritics 0`, accents kept). Triggers on `blocks` keep both in step per row. Every query word is a prefix, and Vietnamese syllables share short prefixes, so without prefix indexes a short word made FTS5 merge every word starting with it first (up to 460 ms on 100,000 encrypted blocks).
- Matching rules: every query word must start a word of a page title or of one block's text; case never matters; letters follow the accent rule (changed 2026-12-10, PLAN P13.5b): *the marks typed must be there, the ones not typed are free*, letter by letter, so "the" finds the, thế, thể, thề; "thê" finds thê, thế, thề, thể; "thế" finds only thế; "d" finds d and đ, "đ" only đ (a letter is its base and its marks in NFD, đ being d with a stroke). Three toggles, shared with find in page and kept per device (`findOptions` in `ui-state.json`), tighten it: **Match case**, **Match whole word** (each query word must be a whole word of the text), **Match accents** (every letter's marks equal the query's, none included, so "con" finds only con). Deleted content and everything under a deleted block is skipped. The rules are pure functions in `packages/model/src/search.ts`; the store asks an index for candidates and keeps those the rules accept.
- How a query runs (`searchBlocks`, `packages/store/src/search.ts`):
  1. **Page titles**: every live page row (few, read through the `blocks_containers` index) is checked against the query. A title equal to the query comes first, then the rest by score.
  2. **Block text**: `blocks_fts_exact` answers when every word was typed with a mark, as before, or with Match accents: a partly accented word is asked for as its Vietnamese spellings that carry the marks typed, joined by OR, one tone per syllable (`exactSpellings`: "thê" asks for thê, thế, thề, thể, thễ, thệ; at most 64, else the folded index); đ is folded there, the rules check it. A word typed without marks, or with a mark Vietnamese does not use, sends the query to `blocks_fts`, and the rules check the marks. With Match whole word the index is asked for whole tokens instead of prefixes. Before the rules, a regular expression per word built from the letters' possible forms rejects most candidates natively (`quickCheck`); measured with `pnpm bench` (100,000 blocks), every case stays under 10 ms but one: Match case on a word found in nearly every block with no block in that case reads the 20,000 rows the scan allows, about 75–80 ms. Matches are read newest first in the index's own order, with no sort, until 200 blocks pass the rules and the trash check; those are ordered by score. Reading stops after 20,000 rows in any case.
  - Score: whole words over prefixes, short texts over long ones; ties go to the newer row. No bm25: ranking every match of a common word cost 90–260 ms on 100,000 blocks.
  - At most 50 results. Each carries the page to open, the titles above it (a record's database included) and a snippet with the matched ranges.
- The search dialog (Ctrl+P or Ctrl+K, or **Search** in the sidebar) searches as you type. With nothing typed it lists pages. A result opens the page scrolled to the block, which is briefly highlighted (drawn by a style rule, since ProseMirror redraws a block whose DOM attributes change). Enter opens in the current view, Shift+Enter in the side peek, Ctrl+Enter in a new tab; clicks follow the usual modifiers.

**`assets`** (`id`, `sha256`, `path`, `media_type`, `size`, `created_at`, `source`)
- Files live in `assets/<first two hash chars>/<sha256>` inside the workspace folder. Writes go to `assets/.staging`, are verified by size and hash, then moved into place; identical bytes are stored once. Storing bytes that are already known rewrites the file only if it is missing or damaged. The worker does the writing (synchronously, like every store call); chosen files are streamed in, never loaded whole.
- The media type comes from the file's first bytes, never from its name. Images are PNG, JPEG, GIF, WebP, BMP and AVIF; SVG is kept as a file, since it can carry scripts. Files over 100 MB are refused. `source` records how a file arrived: `paste`, `drop`, `file`, `preview`, `import`, `site` (a saved site's icon).
- Served only through `mynote-asset://asset/<assetId>`, a privileged scheme registered before the app is ready and handled on the app's session only. The ID is looked up, so a URL can never name a path. Images are served as their type; anything else as `application/octet-stream` with `nosniff` and `default-src 'none'; sandbox`. MyNote never opens or runs a stored file itself; file blocks offer **Save a copy…** and **Show in folder**.
- On open, leftovers in the staging folder are removed and missing files are reported (a notice says how many).
- The store does not refuse a block whose asset is unknown (a block pasted from another workspace); the workspace check reports it and the block shows the file as missing. Assets no block refers to are kept: undo can bring the block back. Removing them is left to a later cleanup with the trash purge.
- With the password lock on, files are encrypted and named by a keyed hash (4.3).

**`import_runs`** and **`import_origins`** (`import_run_id`, `source_system`, `source_id`, `local_id`)
- Record where imported blocks came from. Each import is a new copy; importing twice never overwrites. A future merge mode can use these to update earlier imports.

**`saved_sites`** (`id`, `url`, `title`, `icon_asset_id`, `sort_key`, `created_at`, `updated_at`; migration `0006_saved_sites`)
- The web tabs' start page (PLAN P12.3): http(s) addresses only, a name (the host when none is given), an optional icon asset (the page's icon redrawn by the renderer as a 64 px PNG), and a fractional sort key. Kept in the workspace, so backups, archives and the password lock cover them like everything else; the web session itself keeps nothing. The workspace check verifies the address, the key and the icon.

**`applied_batches`** (`batch_id`, `request_hash`, `result`, `applied_at`)
- Lets a resent change batch (after a lost acknowledgement) return its first result instead of applying twice. A resend with the same ID but different content is refused. Rows older than 7 days are pruned.

**`meta`** (`key`, `value`): workspace ID, root block ID, schema version, created time.

### 6.10 Schema file sketch

```ts
// packages/store/src/schema.ts
import { sqliteTable, text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const blocks = sqliteTable('blocks', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  id: text('id').notNull().unique(),
  type: text('type').notNull(),
  parentId: text('parent_id').references((): any => blocks.id),
  sortKey: text('sort_key').notNull(),
  content: text('content', { mode: 'json' }),
  props: text('props', { mode: 'json' }).notNull().default(sql`'{}'`),
  text: text('text').notNull().default(''),
  searchText: text('search_text').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
}, t => [
  index('blocks_children').on(t.parentId, t.sortKey),
  index('blocks_containers').on(t.type).where(sql`type IN ('page', 'database')`),
  index('blocks_deleted').on(t.deletedAt).where(sql`deleted_at IS NOT NULL`),
]);

export const blockLinks = sqliteTable('block_links', {
  sourceId: text('source_id').notNull(),
  targetId: text('target_id').notNull(),
}, t => [primaryKey({ columns: [t.sourceId, t.targetId] }), index('block_links_target').on(t.targetId)]);

export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  sha256: text('sha256').notNull().unique(),
  path: text('path').notNull(),
  mediaType: text('media_type').notNull(),
  size: integer('size').notNull(),
  source: text('source'),
  createdAt: integer('created_at').notNull(),
});

export const importRuns = sqliteTable('import_runs', {
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  name: text('name').notNull(),
  report: text('report', { mode: 'json' }).notNull(),
  createdAt: integer('created_at').notNull(),
});

export const importOrigins = sqliteTable('import_origins', {
  importRunId: text('import_run_id').notNull().references(() => importRuns.id),
  sourceSystem: text('source_system').notNull(),
  sourceId: text('source_id').notNull(),
  localId: text('local_id').notNull(),
}, t => [primaryKey({ columns: [t.importRunId, t.sourceSystem, t.sourceId] }), index('import_origins_local').on(t.localId)]);

export const appliedBatches = sqliteTable('applied_batches', {
  batchId: text('batch_id').primaryKey(),
  requestHash: text('request_hash').notNull(),
  result: text('result', { mode: 'json' }).notNull(),
  appliedAt: integer('applied_at').notNull(),
}, t => [index('applied_batches_time').on(t.appliedAt)]);

export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
```

The FTS5 tables and their triggers are in hand-written migrations (`0002_blocks_fts`, then `0004_search_prefixes`):

```sql
CREATE VIRTUAL TABLE blocks_fts USING fts5(
  search_text, content='blocks', content_rowid='seq',
  tokenize='unicode61 remove_diacritics 2', prefix='1 2 3 4 5 6'
);
CREATE VIRTUAL TABLE blocks_fts_exact USING fts5(
  search_text, content='blocks', content_rowid='seq',
  tokenize='unicode61 remove_diacritics 0', prefix='1 2 3 4 5 6'
);
CREATE TRIGGER blocks_fts_insert AFTER INSERT ON blocks BEGIN
  INSERT INTO blocks_fts(rowid, search_text) VALUES (new.seq, new.search_text);
  INSERT INTO blocks_fts_exact(rowid, search_text) VALUES (new.seq, new.search_text);
END;
-- blocks_fts_delete and blocks_fts_update do the same with 'delete' rows for both tables.
```

### 6.11 Invariants (checked by tests and by a "check workspace" command)

1. Exactly one `workspace` root; every other block's parent exists.
2. No cycles in `parent_id`.
3. A `page` block's parent type allows pages (registry rule).
4. `content` and `props` pass their type's schema.
5. `block_links`, `blocks_fts`, `blocks_fts_exact` and `text`/`search_text` match what the codec derives from each row (rebuildable).
6. Every asset a block refers to (`assetId`, `thumbnailAssetId`, web mention thumbnails and icons) exists in `assets`, or is reported by the check; missing files on disk are reported when the workspace opens.
7. An acknowledged write is durable (WAL, `synchronous = FULL`).
8. Every `block_history` row has a known kind and a real date, names a block and a page that exist, and has no `before` exactly when it records a block created that day (§14.1). `before` is not checked against the registry: it may predate a format change.
9. English study (§14.6): at most one live `study`, holding exactly one live `vocabulary`; live terms' keys unique; no page or database at any depth under a term; `term_sources` holds exactly the places the terms' contexts name (rebuildable).

---

## 7. Block types and custom blocks

Adding block types is a core requirement: BlockNote does not ship Page, database views, bookmarks, YouTube embeds or a read-only fallback, and more will come.

### 7.1 Two sides of every block type

Each block type is defined once, in two halves that share a name:

| Half | Lives in | Contains |
|---|---|---|
| **Model** | `packages/model/src/blocks/<type>.ts` | Storage type name, zod schemas for `props` and `content`, codec (editor block ⇄ row), plain-text extractor, Markdown renderer, link extractor, which props count as content (6.8), containment rules, content format version. No React. |
| **Editor** | `apps/desktop/src/renderer/blocks/<type>/` | BlockNote spec (`createReactBlockSpec` or `createReactInlineContentSpec`), React rendering, slash menu items, block handle menu items, keyboard behavior. |

The worker uses only the model half (to validate and index writes); the renderer uses both.

### 7.2 Model half: the registry entry

```ts
// packages/model/src/blocks/registry.ts
export interface BlockTypeDefinition<P, C> {
  type: string;                        // stored in blocks.type
  version: number;                     // content/props format version
  props: z.ZodType<P>;
  content: z.ZodType<C> | null;        // null: the block has no inline content
  contentProps: (keyof P)[];           // props whose change bumps updated_at
  text(block: { props: P; content: C | null }): string;      // for search, labels
  links(block: { props: P; content: C | null }): string[];   // mention targets
  markdown(block: { props: P; content: C | null }, children: string): string;  // Markdown export and AI reading
  canContain: 'blocks' | 'pages-and-blocks' | 'pages' | 'records' | 'columns' | 'none';  // 'pages': the workspace root; 'columns': a column list
  refusesChildren?: string[];          // types it may not hold although canContain allows them
  onlyIn?: string[];                   // the only parent types it may sit under (a column: a column list)
  loadChildrenWithParent: boolean;     // false for page and database: their children load separately
  isPage?: boolean;                    // page-like: has its own body, appears in sidebar/trash
  placementOnly?: boolean;             // saved from a hosting editor as placement only (8.3)
  editor?: EditorCodec<P, C>;          // codec: editor block ⇄ props/content, when edited in BlockNote
}

export const blockTypes = defineRegistry([
  paragraph, heading, bulletListItem, numberedListItem, checkListItem,
  toggleListItem, toggleHeading, table, image, file, bookmark, embed,
  page, database, fallback, workspace,
]);
```

Rules enforced by the worker on every write: the type exists; props and content validate; the parent's `canContain` allows the child (pages only where `pages-and-blocks`, `pages` or `records`), the parent does not refuse its type, and a type with `onlyIn` sits under one of those parents.

BlockNote keeps no IDs inside a simple table, so the table codec matches rows and columns with the block's last saved grid by content: first the best order-preserving pairing of rows (or columns) that share at least half their cells, then edited ones in place between those pairs, then whatever is left, in order. Inserting, deleting, moving or duplicating a row or column keeps the other IDs, and an edited row keeps its own; a cell keeps its ID when both its row and its column matched. Past four million cell comparisons the codec falls back to positions.

### 7.3 Editor half: BlockNote custom blocks

BlockNote builds custom blocks with `createReactBlockSpec(config, implementation, extensions?)`, which returns a factory; custom inline content uses `createReactInlineContentSpec`. All specs are combined into one schema with `BlockNoteSchema.create({ blockSpecs: { ...defaultBlockSpecs, … } })`. Slash menu items are supplied through `SuggestionMenuController` with `getDefaultReactSlashMenuItems(editor)` plus MyNote's own items, filtered with `filterSuggestionItems`.

Example: the page block.

```tsx
// apps/desktop/src/renderer/blocks/page/PageBlock.tsx
export const PageBlock = createReactBlockSpec(
  { type: 'page', propSchema: {}, content: 'none' },
  {
    render: ({ block }) => {
      const page = usePageSummary(block.id);     // title/icon from the store, live-updated
      return <PageLink id={block.id} title={page?.title} icon={page?.icon} inTrash={page?.inTrash} />;
    },
  },
);

// apps/desktop/src/renderer/editor/schema.ts
export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    page: PageBlock(),
    database: DatabaseBlock(),
    bookmark: BookmarkBlock(),
    embed: EmbedBlock(),
    fallback: FallbackBlock(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: Mention, webMention: WebMention },
});
```

Note the page block carries **no props in the editor**: the title is read from the store, so the parent editor can never write a stale title (section 6.5). The database block follows the same rule: its schema and views are read from the store and changed only through the view UI.

### 7.4 Custom blocks in the first release

| Type | Editor content | Behavior |
|---|---|---|
| `page` | none | Shows icon and title; click opens, Shift+click opens in side peek. `/page` creates a subpage at the caret and opens it. Deleting it trashes the page (with a Restore notice); undo restores. Cut and paste moves the page (same ID); copy and paste copies it. Duplicate copies the page and its subtree with new IDs ("Title (1)"). **Turn into → Page** makes a block a page with the same ID; its text becomes the title and its children become the body. |
| `database` | none | Renders the Table or List view for its records (section 6.7) with view tabs, toolbar (filter, sort, group, properties) and property cell editors. Records are **not** BlockNote children; the view queries them from the store. `/table view` and `/list view` insert one. Not selectable in BlockNote (`meta.selectable: false`), so ProseMirror leaves events inside the view alone; the view is marked as an input island (`data-mynote-island`), so block selection and MyNote's clipboard handlers ignore its inputs and menus. |
| `bookmark` | none | URL card with stored title, description, provider and snapshot image; ↻ refetches on demand. Props `{ url, title?, description?, provider?, thumbnailAssetId? }`. |
| `embed` | none | YouTube only: stored thumbnail, title and author; **Play** opens the player in an isolated window with no app bridge. Props `{ url, title?, provider?, author?, thumbnailAssetId? }`; the URL must be a YouTube video. |
| `image`, `file` | none | Stored as assets: props `{ assetId, name?, caption? }`, and for images `width?` (PLAN P11.9): the width it was resized to, in whole CSS pixels within 40–4,000, stored only when set (`imageWidth` in the model; 0 in the editor for none). An image without a width shows at its own size up to the column; with one, at that width (height following), never wider than its column, which shrinks it without changing what is stored. Hovering shows a bar on its right edge that resizes it (the width follows the mouse on the frame and is stored once on release: one undo step) a Caption button when it has no caption, **View full size**, and **Copy image** (the picture on the clipboard as PNG, through the main process: Electron reads PNG, JPEG and BMP; other formats are refused with a pointer to Save a copy…). The caption line shows only when there is a caption or one is being added, and is edited in place: the line is an input island (`data-mynote-island`), and `editor/island-events.ts` makes ProseMirror skip its own handling of keys, presses, input and clipboard events from islands, so they reach React while the image stays selectable. Enter or a click elsewhere keeps the text, Escape gives back what was there, an empty caption hides the line again. **View full size** (or a double-click on the picture) opens the image viewer (`blocks/media/ImageViewer.tsx`), a large `Dialog` filling the window below the title bar (whose window buttons Windows draws over the page), with a margin: the picture fitted with a margin and never enlarged, the wheel or a touchpad pinch zooming at the pointer (from half the fitted scale to 1,000 %), a drag moving a picture larger than the window (its edges never come inside it), a double-click switching between fitted and its own size, + − 0 1 and the arrows from the keyboard, Copy image, and Escape or a press on the dark area to close. The zoom and pan are pure functions in `image-view.ts`. The Notion export reads the width from the `<img>` style; Markdown has none. Files show name and size and offer **Save a copy…** and **Show in folder**. They replace BlockNote's URL-based defaults. In the editor, unset props are empty strings. |
| `callout` | inline | MyNote's own (PLAN P11.4): text beside an emoji in a box, holding blocks inside like Notion's. Props are the text block's (`textColor`, `backgroundColor`, `textAlignment`) plus `icon?`: one emoji (a sequence counts, at most 32 code units), stored only when it is not the default 💡; `''` means no icon. A background colour colours the box, rounded, children included; with none it is the quiet surface code blocks use. Drawn with BlockNote's `renderFrame` (`blocks/callout/CalloutBlock.tsx`): the frame holds the icon button and a slot where BlockNote mounts the text and then the children, so the children sit inside the box, aligned with the text. The icon opens the page icon grid (`ui/icon-picker`), with Remove; without an icon a button shows on hover. Enter starts a block inside (`enter: 'into-children'`), Enter on an empty last block inside leaves the callout, Backspace at the start of the text turns it into a paragraph that keeps its blocks; a block dropped on it goes inside. Slash item after Quote, and in Turn into. Markdown out: `> 💡 text` (the icon, then children after it). In: Notion export `<aside class="callout">` (icon and `…_background` colour from `data-notion-callout-*`, the first paragraph as its text), Notion paste (`format.page_icon`, `block_color`, the title as rich text), GitHub alerts (`> [!WARNING]`: an icon and a colour per kind). An icon that is not an emoji (Notion's uploaded images) becomes the default. |
| `columnList`, `column` | none | Column layouts (PLAN P11.6–P11.7), MyNote's own on BlockNote's layout blocks (`layoutOnly`; not `@blocknote/xl-multi-column`). A column list holds two or more columns (`children: { allow: ['column'], min: 2 }`) and dissolves into its blocks when one is left; a column (`placeable: 'namedOnly'`) sits only in a column list, holds any block but a column list (pages too, as in Notion) and goes away with its last block. In the registry: `canContain: 'columns'` for the list; `onlyIn: ['columnList']` and `refusesChildren: ['columnList']` for the column. A column's `width` is its share of the row relative to the others (CSS `flex-grow`), stored only when it is not 1, rounded to four decimals and kept within 0.05–20; neither has text, and Markdown out flattens them into their blocks. Drawn as frames (`blocks/columns/`): the list is a row, each column a slot; BlockNote's trailing click area is hidden inside columns. Made with the slash items 2–5 columns (the empty line becomes the columns, caret in the first) or by dragging a block by its handle to the left or right edge of another block (`editor/columns.ts`: BlockNote's drop cursor draws upright there through its `computeDropPosition` hook, and a ProseMirror `handleDrop` ordered before BlockNote's puts the blocks in a new column beside the target, making a column list for a block outside columns; the target is the block under the pointer when its parent may hold a column list, so a toggle's child gets columns inside the toggle; at most 5 columns). The handle in the gap before a column resizes it against its left neighbour (one undo step on release; it sits above BlockNote's side menu, which opens in the same gap). In block mode Ctrl+Shift+←/→ moves the selected blocks to the column on that side, at the same place; Ctrl+Shift+↑/↓ at a column's edge moves them out of the whole column list; Shift+Tab does nothing directly in a column. Arrows in block mode pass through columns to their blocks, and Shift+↑ past a column's first block selects the column list, which copies and pastes like any block. BlockNote gives a column list no handle of its own (hovering always finds a block in a column), so **Unwrap columns** is in the handle menu of any block in a column: the list gives way to its blocks, one column after another. A column copied on its own pastes as its blocks. In: Notion export `div.column-list` (widths from `data-notion-column-ratio`, else the inline `width:%`, scaled to average 1) and Notion paste (`column_list`, `format.column_ratio`); a layout left with fewer than two columns of content imports as plain blocks (`columns-flattened`). |
| `fallback` | none | Read-only box for unsupported imported types, showing the source type and readable text; keeps source data. Props `{ sourceSystem, sourceType, text, source? }`: the source record, sanitized, at most 256 KiB as JSON. Inside the editor the record is a JSON string, since BlockNote props are primitives. May hold ordinary blocks (preserved children). |
| `mention` (inline) | — | Link to a page or block by ID; current title or text; struck through when in trash or missing. |
| `webMention` (inline) | — | Stored link preview drawn as Notion draws a link mention: the site's icon (stored; YouTube's mark is drawn by the app), the author or site in grey, the title underlined, the pointing-hand cursor. Resting on it for half a second opens a card from what is stored (the embed's look for a video, the bookmark's for a page) with Copy link; a click on either opens the link in the default browser. Right-click opens the link menu (§10). |
| `equation` | plain | Block equation (PLAN P11.5): TeX source stored like a code block's text (one unstyled run, so it is the block's search text), no props, no children; Markdown `$$` on lines of its own. Drawn with KaTeX (MIT, bundled with its fonts, `trust: false`, results cached; `blocks/equation/`). Built on BlockNote's source-with-preview support (`meta.hasPreview`, `SourceBlockWithPreview`): the source is the node's plain content, so typing, undo and copy treat it as text, and the drawing shows in its place. The slash item (Block equation, aliases math/tex/latex) opens its source popup at once; a click or Enter on the selected equation opens it, Enter or OK closes it, Shift+Enter adds a line, Escape closes it. While the source has an error, the last drawing that worked stays up and the error shows under the source; closed with an error, the block shows "Invalid equation". `meta.code` is set so ProseMirror keeps line breaks when it reads typed text back. Opening a source by clicking the drawing or with Enter selects all of it (PLAN P11.10), so typing or a paste replaces it, as in Notion; a new empty equation keeps its caret. The selection is made in a microtask right after BlockNote puts the caret in the source (a timer runs after keys already typed: Chromium runs input before timers). BlockNote draws an open source below its equation, outside the equation's box, and ProseMirror 1.44 places the caret itself on every press, reading a point outside a block's box as "after the block": a press inside an open source is left to the browser (`handleDOMEvents.mousedown` in `editor/equation-input.ts`), and ProseMirror reads the caret back. The source is coloured as TeX by the code blocks' highlighter (`meta.highlight: () => 'latex'`, Shiki's grammar, both themes). |
| `equation` (inline) | plain | Inline equation `{ expression }`, the editor's `inlineEquation`: drawn inline, its source popup open while the caret is inside the source. Made by typing `$$x^2$$` (undo gives back the dollars; as in Notion, also `$$` typed before existing text and then after it, whatever marks the text carries, inline code included, but never in a code block or another equation), Ctrl+Shift+E (the selected text becomes the source, or an empty equation starts), or the Inline equation slash item. Its text, for search and labels, is the source; Markdown `$x^2$`. A paste into any equation's source (or a code block) is the plain text as it came, on one line in an inline one. A click on the drawing selects its whole source, a click inside places the caret; arrowing into one keeps the caret where it came in. |

Built-in BlockNote blocks used as they are (with their model half defined): paragraph, headings, bulleted/numbered/check list items, toggle list items and toggle headings, simple table, and since P11 the divider, quote and code block:

- **`divider`**: no props, no content, no children; Markdown `---`. Typing `---` at the start of a line works as in Notion (`editor/divider-caret.ts`, which replaces BlockNote's shortcut): an empty line becomes the divider with the caret on a new line below it; a line with text keeps it and gets the divider above, caret still before the text. Undo first gives back the typed `---`. The slash item also moves the caret to a new line below, in the same transaction.
- **`quote`**: a text block (colours, rich text) that may hold blocks, like Notion's; Markdown `> `.
- **`codeBlock`**: plain text in one unstyled run (styles and links are dropped on save) and `{ language?, wrap? }`; `wrap: false` (stored only when off) makes long lines scroll instead of folding, Notion's "Wrap code" turned off. Wrap is on by default, as in Notion (a real export marked all 3,985 code blocks `code-wrap`; a `<pre>` without it imports as `wrap: false`, and Notion paste reads `format.code_wrap === false`). The editor's code block is BlockNote's with `wrap` added to its config's prop schema (BlockNote builds node attributes from the config when the schema is created), so it saves, undoes and copies like the language and shows as `data-wrap="false"`; ProseMirror's inline content wraps, so CSS sets `white-space: pre` on the code only when it is off. The language is stored as the source named it ("TypeScript", "tsx"); plain text is stored as no language. The editor opens it under the id its highlighter knows (`codeLanguageId` over `CODE_LANGUAGES`: Shiki grammar ids covering the languages Notion offers that Shiki has). A name outside the list opens as plain text, because BlockNote's code block throws on a language its picker lacks; the stored name changes only if that block is edited. Highlighting is Shiki (MIT) with its JavaScript regex engine and precompiled grammars, bundled (offline), each grammar a chunk loaded when a block first needs it (`editor/code-highlighting.ts`, `editor/code-language-loaders.ts`); token colours follow the app theme. Over the hovered block, outside BlockNote's DOM (`editor/CodeBlockControls.tsx`), the language at the top left opens a list with a search box (`matchCodeLanguages`: exact name, id or alias, then prefixes, then a word of the name; recent languages first and on ties), and **Copy** at the top right has the main process write the clipboard (`clipboard.writeText`); BlockNote's own `<select>` is hidden. The languages picked last (five, in localStorage, UI state of this device) lead the list, and a new empty code block starts in the latest. Editing (`editor/code-block-input.ts`, ordered before BlockNote's code block keys with `runsBefore`): ``` makes a code block at once (the rest of the line becomes its code; undo gives back the backticks); Tab and Shift+Tab indent and outdent every selected line, and Shift+Tab never leaves the block; Ctrl+A selects the code, a second Ctrl+A the page; ArrowDown on the last line of the page's last block opens a new line below. Any code block a transaction touches is moved to a language id the editor knows in the same transaction, because BlockNote throws on any other. Paste: inside a code block, the plain text as it came; otherwise VS Code's own format (language from `vscode-editor-data`, the code escaped; a Markdown file is read as Markdown), HTML holding `<pre>` (each becomes one code block holding only the code, the language from `language-*`, `lang-*` or GitHub's `highlight-source-*` classes on it, its `<code>` or a wrapper), and Markdown text whose fences name a language (rewritten to editor ids first, since BlockNote draws the block while reading Markdown). Markdown fences are longer than any backtick run inside.

Blocks whose type holds no children (`canContain: 'none'`: divider, code, media, tables) never keep any in the editor: a block that Tab or a drop nests under one moves back out right after it, caret included, in the same transaction (`editor/page-containment.ts`). Without this the store refuses the save.

Fallback boxes written before a type existed are upgraded when the workspace opens (`packages/store/src/upgrades.ts`): Notion and Markdown boxes for `divider`, `code` (language from the source record), `quote` (plain text), from version 2 `callout` (plain text; icon and colour from the export's `icon`/`color`, the pasted record's `format` or a Markdown alert's `kind`) from version 3 `equation` (the box's text is the TeX) and from version 4 Notion paste's `bookmark`, `embed`, `drive` and YouTube `video` boxes (the address from the kept record; `notionRecordWebBlock`, `@mynote/model`) become those types, a converted block that holds no children hands its children to its parent right after itself, and a box whose data the new type refuses stays a box. It runs once per workspace and upgrade version (`fallback_upgrade_version` in `meta`); a later P11 type raises the version and adds its rule. On the user's workspace it converted 8,852 boxes in about 1.3 s, once.

### 7.5 Adding a new block type later

1. Write the model half and add it to the registry (schemas, codec, text, links, containment).
2. Write the editor half (spec, rendering, slash item, menu items).
3. Add it to `BlockNoteSchema.create`.
4. Add codec round-trip tests and one E2E test.

No storage code and no migration are needed for a new type, because `content` and `props` are JSON validated by the registry. A migration is needed only when an existing type's format changes (bump its `version` and add an upgrade function).

---

## 8. Editor ⇄ store data flow

### 8.1 Opening a page

1. The renderer calls `blocks.loadTree(rootId)`. The root is usually a page, but it can be any block, for example one journal week (section 14.3); the editor then shows that block and its subtree.
2. The worker runs one recursive query: all live descendants of the page, stopping below blocks whose type has `loadChildrenWithParent = false` (child pages and databases appear as leaves).

   ```sql
   WITH RECURSIVE tree AS (
     SELECT b.*, 0 AS depth FROM blocks b WHERE b.parent_id = :rootId AND b.deleted_at IS NULL
     UNION ALL
     SELECT c.*, t.depth + 1 FROM blocks c JOIN tree t ON c.parent_id = t.id
     WHERE c.deleted_at IS NULL AND t.type NOT IN ('page', 'database') AND t.depth < 64
   )
   SELECT id, type, parent_id, sort_key, content, props FROM tree;
   ```

3. The renderer builds the tree (children sorted by `sort_key`, then `id`), converts rows to BlockNote blocks with each type's codec, and loads them into the editor. It also keeps the `id → sort_key` map.
4. Page title, icon, backlinks and summaries of child pages and mentioned targets load alongside. The load also answers the page's `created_at` and an edited time: the latest `updated_at` of the page row and the rows loaded with it, not counting pages and databases inside it. Deleting a block does not move it. The page header shows both as relative times ("Created 3 days ago · Edited just now"); Edited moves to now when that editor's changes are saved.

### 8.2 Capturing changes

BlockNote reports per-block changes: `editor.onChange((editor, { getChanges }) => …)`, where each change is `insert`, `delete`, `update` or `move` with the block and, for updates and moves, its previous state.

The renderer keeps a **dirty set** rather than replaying changes one by one:

- `insert` / `update` / `move`: mark the block (and, for insert, every block in its subtree) dirty.
- `delete`: mark the block deleted (its subtree is hidden by the soft delete; no need to list descendants).
- Changes applied by MyNote itself (store patches, section 8.5) are ignored.

### 8.3 Flushing

A save queue flushes the dirty set **300 ms after the last change, and at least every 2 s while typing**; it also flushes on page navigation, before side peek closes, before switching or closing a tab (9.2) and before the window closes.

For each dirty block still present in the editor:
1. Read the current block (`editor.getBlock(id)`), its parent (`editor.getParentBlock(id)`) and its siblings.
2. Compute `sort_key`: keep the existing key if it still sorts between the neighbors' keys; otherwise generate one between them (processing siblings in order, so several new neighbors get consecutive keys from `generateNKeysBetween`).
3. Encode with the type's codec: `content`, `props`, `text`.
4. For `page` and `database` blocks, send **placement only** (`parent_id`, `sort_key`). Their title, icon, schema and views are edited through their own UI and saved by dedicated operations (8.7), never from the hosting editor.

The batch goes to the worker as one request:

```ts
type BlockChange =
  | { op: 'upsert'; id: string; type: string; parentId: string; sortKey: string; content: unknown; props: unknown }
  | { op: 'place'; id: string; parentId: string; sortKey: string }        // pages embedded in another page
  | { op: 'delete'; id: string };

interface ApplyChangesRequest { batchId: string; rootId: string; changes: BlockChange[] }  // rootId: the editor's root block
```

### 8.4 Applying in the worker

In one `BEGIN IMMEDIATE` transaction:

1. **Idempotency:** a `batchId` already applied returns the stored result (a resent batch after a lost acknowledgement does nothing twice).
2. **Order** the changes parents-first. The renderer's dirty set has no order, so the worker sorts `upsert` and `place` changes topologically by `parentId` (a parent that is new in the batch comes before its children; deletes go last). Foreign keys stay checked per statement, so an ordering bug fails loudly instead of leaving orphan rows. Bulk loads (import, opening an archive) follow the same rule for now; deferring foreign-key checks there (`PRAGMA defer_foreign_keys`) is an option if sorting proves awkward.
3. **Validate** every change against the registry: type, schemas, containment; parents exist and are live (in the database or earlier in the batch); moves create no cycle. Every change stays inside the editor's root: an existing block must currently sit under `rootId`, and so must its new parent. Pages and the workspace root are never upserted from an editor (pages send `place` only), and a block whose type changes must still be allowed to hold its live children.
4. **Write**: insert or update rows; set `created_at` on insert, `updated_at` when content changed (6.8); a re-inserted deleted ID clears `deleted_at`; deletes set `deleted_at`. An upsert identical to the stored row writes nothing, so a batch that lists unchanged blocks still writes only the changed rows.
5. **Index** only the changed rows: `block_links` for blocks whose content changed; FTS via triggers.
6. Commit with `synchronous = FULL`, then acknowledge. The UI shows **Saved** only after the acknowledgement.

On failure the batch is rolled back, the dirty set is kept, the status shows **Not saved · Retry**, and the queue resends the same batch (same `batchId`) with backoff (0.5, 1, 2, 4 s). A permanent error (`invalid-change`, `batch-conflict`, `invalid-request`, `not-found`) or running out of retries puts the batch's blocks back into the dirty set and writes the editor's document to a recovery file; the next edit or **Retry** tries again, and a later successful save removes the file. Before the window closes, the queue tries once and writes the recovery file if that fails. Recovery files are written by the main process (so they work when the worker does not) to `<profile>/recovery/<pageId>.json`; on the next start MyNote offers **Restore** (the document is loaded into the editor and saved like any edit) or **Discard**. With the password lock on (4.3), recovery files must be encrypted too (P9).

### 8.5 Changes from outside the editor

Some operations change a page that is open in an editor: moving a page from the sidebar, creating a subpage from the sidebar, restoring from the trash, duplicating, repairing from a Notion export. The worker returns the affected rows (rows now placed, IDs no longer live); the renderer applies them to any open editor as **patches that do not enter undo history**, and updates its `sort_key` map. A block placed by a patch goes before the first saved sibling that sorts after it; an ordinary block moved in from another page arrives with its subtree; a block whose stored props or content differ from what the editor shows (`showsOtherData`, placement-only blocks aside) is refreshed in place. The open editors are saved before such an operation, so a patch never races a pending edit of the same block.

To keep things simple, **one page is open in at most one editor at a time**. The active tab's editors (main view and side peek) are shown; a few recently used tabs keep theirs alive while hidden (9.2), and a hidden tab that names a page a shown or more recent tab shows loses its editors, so the rule holds however many tabs are open. Within the active tab, opening a page that is already open in the other editor focuses that editor instead. Two tabs may name the same page: they never have editors at the same time, and the page is loaded fresh when the tab that lost its editor becomes active. Store patches (below) reach hidden editors too. Because an editor can be rooted at any block (8.1), the rule is per subtree: if the requested root is inside, or contains, a subtree already open in the other editor, that editor is focused instead.

### 8.6 Undo

Undo and redo stay inside BlockNote (ProseMirror history). An undo produces ordinary changes, which are saved like any edit; a deleted block coming back with its old ID clears `deleted_at`. Autosave never adds undo steps. Edits less than ~500 ms apart may merge into one undo step (ProseMirror behavior).

### 8.7 Operations handled in the worker

| Operation | Rows written |
|---|---|
| Create page (sidebar **+**, `/page`) | 1 (the page) |
| Rename page | 1 |
| Move page or block (sidebar drag, **Move to…**) | 1 |
| Trash / restore page | 1 |
| Duplicate page | 1 per copied block (the live subtree, subpages included); mentions inside the copy that point into the copy are remapped to the new IDs; the copy goes right after the original as `Title (n)`, n being the first number no sibling uses |
| Turn into → Page | 1 (same ID and place; the plain text, trimmed, becomes the title; mentions in it are not kept) |
| Create database (`/table view`, `/list view`) | 1 |
| Add record | 1 |
| Set record value | 1 |
| Change database schema or view | 1 (the database block; record values are read under the new schema, not rewritten) |
| Duplicate database | 1 per copied block (the database, its records and their bodies), as for a page |
| Store an asset (paste, drop, `/image`, `/file`, preview image) | 1 asset row, or none when the same bytes are already stored; the block is saved from the editor as 1 row |
| Paste N blocks | N (new IDs; links inside the paste remapped), saved from the editor. Each page in the paste adds 1 row per copied block for a copy, or 1 for a cut (the page moves with its ID). |

---

## 9. Navigation and links

### 9.1 Pages and links

- **Sidebar**: children of the root, then of each expanded page, only blocks with `isPage` that sit directly on a page (pages inside toggles stay on their page). Drag (top/bottom quarter: beside; middle: inside), **⋯** menu: rename, duplicate, move up/down, **Move to…**, open in side peek, open in new tab, move to trash. A move from the sidebar shows a notice with **Undo**, which puts the page back with its old key. The sidebar opens with Search and New page, ends with the trash (with its count) and the theme switch, and closes with Ctrl+\ or its header button; while closed, the left edge of the window shows it floating over the page. Whether it is open is kept per device in localStorage, like which pages are expanded.
- **Side peek**: a second editor for another page, with its own save queue. It sits beside the main view, which makes room for it. Its bar has Close, Open as full page, the peek editor's own save status and the page menu. Its left edge is a focusable separator: drag it, or use the arrow keys (Shift for bigger steps, Home / End for the limits, Enter or a double-click for the default 520 px). The width is kept in the tab session (§9.2); on screen the peek always leaves the page at least 420 px, or half the view when the window is too small for that.
- **Opening a block link**: load the target's page, open collapsed ancestor toggles, scroll to the block and highlight it for two seconds. Returning to a page restores its scroll position.
- **Deep links** `mynote://workspace/<workspaceId>/block/<blockId>`: parsed strictly (two UUIDs, nothing else, never a path); delivered through the single-instance handoff or launch arguments, queued in the main process until the renderer says it is ready (again after a reload), and refused with a notice when they name another workspace (the main process compares the workspace ID). The protocol is registered by the installer only (`protocols` in `electron-builder.yml`); the app never calls `setAsDefaultProtocolClient`, so development runs never write to the registry.
- **Copy link to block** asks the main process to put the `mynote://` link on the clipboard as text (the link names the workspace and the block, so no internal format is needed); pasting a link for this workspace inserts a mention, and a link for another workspace pastes as plain text.

### 9.2 Tabs and views

A browser gives each Notion page its own tab, and the URL (`/<page>?p=<peek>&pm=s`) captures the whole view, side peek included. MyNote has no address bar, so it keeps the same idea as an explicit **view**:

```ts
interface View {
  main: string;                    // page ID shown full width
  peek?: string;                   // record or page in side peek
  scroll?: { main: number; peek?: number; mainAnchor?: ScrollAnchor; peekAnchor?: ScrollAnchor };
}

interface Tab {
  id: string;
  back: View[];                    // capped at 50
  current: View;
  forward: View[];
}

interface TabSession { tabs: Tab[]; activeTabId: string; peekWidth: number }
```

- **A tab is one view, not one page.** Opening, closing or switching the side peek changes the current tab's view. Navigating to another page pushes the old view onto `back` and clears `forward`. Opening and closing the side peek replaces the current view instead of adding history steps, so Back leaves the page rather than stepping through peeks.
- **The active tab and a few recent ones are live** (PLAN P13.2; before it, only the active tab was). Switching tabs flushes every live save queue (8.3) and waits for the acknowledgements. The four most recently shown page tabs (`KEPT_TABS`, the active one included) stay mounted: their views render through a portal into a host element (`shell/tabs/KeptTab.tsx`) that sits in the views slot while the tab is shown and is taken out of the document while it is hidden, so editors, save queues and React state stay alive and nothing hidden can be clicked, focused, found or matched. The host saves its scroll offsets and the last focused element when it leaves and puts them back before paint when it returns, so the tab is as it was, caret included, in about 90 ms for a 2,000-block page (against 640 ms to load it). A hidden tab is not kept when it shows a page a more recent kept tab shows (one page, one editor, 8.5) or a page of more than 2,000 blocks (about 67 MB each in the renderer). An editor reports itself shown while its container is in the document (`EditorHandle.shown`): navigation and menus use shown editors, flushes and store patches reach every live one, and listeners outside an editor's container must ignore a detached one (the block selection's window key listener does). Other inactive tabs are plain `View` data and load when shown. While a flush fails, the switch still happens; the dirty set and the retry stay with the save queue, which outlives the editor (8.4).
- **Reading position.** A view's scroll is kept as pixels and as an anchor: the block at the top of the view and the offset of its top edge (`mainAnchor`, `peekAnchor` in `View.scroll`, saved in `ui-state.json`). A page that loads at a position stays invisible until it is placed by the anchor (by pixels when the block is gone or hidden in a closed toggle), without the slide-in, and a resize observer on its content keeps the block in place while content above it lays out late (images, code colours, database views), until the reader scrolls, clicks or types, or 3 s pass.
- **Titles and icons** on the tab strip come from the store and update with renames, like mentions.
- **Page layout** (PLAN P13.8). A page is laid out the same wherever it is shown, in the main view and in the side peek alike. By default it is one column, 760 px (1080 px once it holds a database), centred; the peek is narrower only when its panel is. **Page layout…** in the page's ⋯ menu (main view or peek) opens a panel: the width as a slider, 30 to 100 % of the view showing the page; the alignment (left, centre, right); and **Default**, which brings back the column, centred. It is the page's own `layout` prop (`{ width?, align?: 'left' | 'right' }`, nothing for the default), set by `pages.update` and read through `blocks.resolve`, so every view of the page follows it; it is layout, not content, so it does not move the page's edited time. While the slider moves, every view of the page redraws from a preview (`services/page-layout.ts`), saved after a 250 ms pause. `fullWidth: true`, written by a development build before layouts had a width, reads as `{ width: 100 }` and goes when a layout is set.
- **Zoom** (PLAN P13.3). Ctrl +/−, Ctrl+scroll and Ctrl+0 zoom the page area only, by Chrome's steps (25 % to 500 %, `shared/zoom.ts`); the sidebar, the tab strip and the bars keep their size. Note pages share one level for this device (`pageZoom` in `ui-state.json`), applied as CSS `zoom` on the page column (`--page-zoom`), so text reflows as in Chrome and the scroll bar keeps its size. Ctrl+scroll counts only over a page (`data-zoom-area`) and steps once per mouse notch. A web tab zooms its own page (`setZoomFactor`); Chromium keeps the level per site in the private session, so the other pages of the site follow and nothing is written to disk (§10). Keys pressed in a web page and Ctrl+scroll there (Electron's `zoom-changed`) are handled by the main process. The indicator, like Chrome's, is a magnifier in the view's bar (a web tab's address) while the level is not 100 %; each change opens it to "110 %  −  +  Reset" for 1.5 s, and a click keeps it open. It opens inside the bar, not as a bubble below it, because a web tab's page is a native view drawn over anything below the bar. The page menu has the same controls. **Under CSS `zoom`**, `getBoundingClientRect()` and pointer events give screen pixels while lengths set on an element inside a page are multiplied by the page's zoom: code that places something inside a page from screen pixels divides by the element's zoom first (`ui/zoom/css-zoom.ts`: the selection tint, code block controls, image resizing, `Menu` and `Popover`). Floating UI divides by the zoom of the floating element's offset parent itself, so BlockNote's menus are placed right; BlockNote's slash menu widened itself by its zoomed width on every update, so MyNote passes its own copy of that menu's rules (`editor/suggestion-menu-position.ts`).
- **Pinch zoom** (PLAN P13.4). A touchpad pinch magnifies the page area without laying it out again, as Chrome's does, from 100 % to 300 % (`PINCH_MAX`), with no indicator. Chromium sends a touchpad pinch as `wheel` events with `ctrlKey` set while the Ctrl key is up, each a fraction of a pixel (100 × the logarithm of the step's scale); Ctrl+scroll has the key down (`ui/zoom/ctrl-key.ts` reads the key's real state from keys and mouse events), and a mouse notch is a whole 100 or 120 pixels besides (`isPinch`, `ui/zoom/pinch.ts`). Found with Chromium's synthesized touchpad pinch (`Input.synthesizePinchGesture`, source "mouse"), which the E2E tests use too. Note pages: each view's scroll area (the main page, the side peek) is drawn with `transform: translate() scale()` from its top-left corner inside a frame that clips it (`page/use-pinch.ts`), keeping the point under the fingers in place; while magnified, scrolling moves the magnifier first and then the page, as Chrome's visual viewport does, unless something scrollable inside takes it. Ctrl+0 and pinching back to 100 % take it away; it is never saved. The magnified area carries `data-pinch` with its scale. A transform also makes the area the containing block of fixed elements inside it (they scroll with it): `drawScale` (zoom × pinch) and `fixedSpace` in `ui/zoom/css-zoom.ts` turn screen pixels into the page's own for the selection tint, the box selection, block drag, the code block controls, image resizing, the slash menu, `Menu` and `Popover`. ProseMirror's hit testing and Floating UI handle transforms themselves. Web tabs use Chromium's own pinch, turned on for their pages only (`setVisualZoomLevelLimits(1, 3)`, set again for each page loaded; Electron turns it off).
- **Find in page** (PLAN P13.5). Ctrl+F opens a bar like Chrome's (the box, "3/12", previous, next, close) for the active tab; Enter and Shift+Enter, F3 and Shift+F3, Ctrl+G and Ctrl+Shift+G step and wrap; the selected text, when it is a short piece of one line, becomes the query; Escape closes it and leaves the current match selected; another tab closes it, and the last query is kept for the next time (`services/find.ts`). Note pages: the bar sits in the main view's top-right corner, over the page (`page/PageFind.tsx`). It finds in the main page's block text, code and table cells, anywhere in a word as Chrome does, with the search rules for case and accents (§6.9: the marks typed must be there; `ui/find/match.ts`, on the model's letters; matches never overlap) and the same three toggles in the bar (Match case, Match whole word, Match accents; Alt+C, Alt+W, Alt+A; whole word needs a boundary where the query starts or ends with a letter). It reads the editor's DOM text by block (`page/page-find.ts`) and draws every match and the current one with the CSS Custom Highlight API (`::highlight(mynote-find)`, `mynote-find-current`), so BlockNote's DOM is never changed; a mutation observer finds again after edits, keeping the current match by its place. A new query starts at the first match in view. The current match is scrolled to the middle when it is out of view, and a closed toggle holding it is opened through its own button, so the open state is saved. Not searched: the title (an input, which highlights cannot reach), database views (islands with controls of their own), equations' renderings and the side peek. Web tabs: Chromium's own find on the tab's page (`web.find`, `web.stopFind`, `found` events), which draws the matches itself and offers Match case only (Electron 45's `findInPage`), so the other two toggles are disabled there; the bar lives in MyNote's renderer, so it is never found, in a row under the address bar that moves the page's native view down rather than being covered by it. Ctrl+F, Ctrl+G and F3 pressed in a web page are passed to MyNote like the tab keys. On Escape the page takes the focus before the find stops, or Chromium does not turn the match into a selection.
- **Title bar** (PLAN P13.1). The window has no title bar of its own (`titleBarStyle: 'hidden'`): the top row, the sidebar's head and the tab strip, 40 px, is the title bar. Windows still draws minimize, maximize and close over the row's right end (`titleBarOverlay`, in the chrome colours of the theme, updated with it), and the row leaves that space free with `env(titlebar-area-*)`. The row's empty space is a drag region (`-webkit-app-region: drag`), and everything that takes the mouse in it is `no-drag`. Chromium keeps a drag region under any element drawn over it unless that element is `no-drag`, so every layer that can cover the row is (`styles/base.css`, the dialog scrim, menus, popovers, the mention card); a new overlay must be too. Screens without the row (startup, the password screen) draw a drag strip at the top (`ui/window/DragStrip.tsx`). The window's size, position and maximized state are kept per device under `window` in `settings.json` and restored on a screen that still shows its top edge, else centred on the main screen. At a fractional display scale Electron gives a window a few pixels more than asked, so while the window keeps the bounds it opened with, the asked bounds are saved again (`main/window-state.ts`).
- **Layout.** The tab strip runs along the top on the sidebar's colour; the active tab flows into the main view's bar, which holds back/forward, the breadcrumb (ancestors, then the page), the save status, the number of places that link to the page and the page's ⋯ menu. There is no status bar.
- **Missing pages.** If a tab's page goes to the trash or is purged, that tab says so in place of the editor ("“Title” is in the trash" with **Restore** and **Close tab**, or "This page was deleted" with **Go back** and **Close tab**), and the breadcrumb reads "Trash / title". A trashed side-peek page just closes the peek. Pages and blocks shown by reference (tab titles, page blocks, mentions, breadcrumbs) read their label and state from one renderer cache that refreshes whenever the store changes.
- **Web tabs** (PLAN P12.2) sit in the same strip: `{ id, kind: 'web', url }` beside the page tabs (`ShellTab` in `shell/tabs/tabs.ts`); `url: null` is the start page. Their history lives with the page in the main process (§10), not in `back`/`forward`. They are never saved: `savedSession` leaves them out of `ui-state.json`, so they close for good with the app; a session with only web tabs saves nothing and the last saved one stays. Page actions (navigate, peek, scroll) leave a web tab alone; opening a page while one is active opens a new page tab in front.
- **Opening in a new tab**: Ctrl+click or middle-click on a page link, mention, sidebar row, page block or database record; **Open in new tab** in the ⋯ menu. Ctrl+Shift+click opens the new tab in front. New tabs open to the right of the current one.
- **Keys** (the defaults; Settings › Shortcuts changes them, §9.5): Ctrl+T new tab (the search dialog; the chosen page or block opens in a new tab in front; the tab strip's **+** does the same; its first row, **Start page**, opens a new web tab on its start page, where an address is typed; the row stays while nothing is typed or the text names it, such as `web`), Ctrl+W close tab (closing the last tab opens the workspace's first page), Ctrl+Shift+T reopen the last closed tab (last 10 kept, in memory only), Ctrl+Tab / Ctrl+Shift+Tab next and previous, Ctrl+1…8 tab by position, Ctrl+9 last tab, Alt+Left / Alt+Right and the mouse back/forward buttons for history.
- **Tab strip**: drag to reorder; middle-click closes; at most ~20 tabs shrink to fit, then the strip scrolls. Right-click opens the tab menu: Duplicate tab (copies the view and history), Close tab, Close other tabs, Close tabs to the right, Reopen closed tab. Closing several tabs puts each on the closed list, left to right, so Reopen closed tab brings them back one at a time, rightmost first; the tab that was right-clicked becomes active when the active tab closes.
- **Persistence.** The `TabSession` is saved, debounced by 500 ms and on quit, to `ui-state.json` in the app's user-data folder, keyed by workspace ID. It is UI state for this device, so it is **not** stored in the workspace database and never travels with backups or exports. On start, missing pages are dropped from history; a tab whose current page is gone shows the notice above.
- One window only in the first release. Tearing a tab off into a second window is On demand (it would need the one-page-one-editor rule to span windows).

### 9.3 Theme

- **Choice**: Light, Dark or System (follow Windows), switched at the foot of the sidebar. System is the default.
- **One mechanism.** The main process sets `nativeTheme.themeSource`, which decides what `prefers-color-scheme` answers in every window. The app's CSS variables (`styles/tokens.css`), BlockNote and Mantine all follow that media query, so nothing else tracks the theme. The native window background follows too, so the window opens in the right colours with no white flash.
- **Stored** for this device under `theme` in `ui-state.json`, applied before the window is created. Operations `theme.get` and `theme.set` (main process, validated like every payload).
- **Colours** are the design tokens of `design/ui-prototype.html`; BlockNote's editor and menu colour variables are mapped to them, except text highlight colours.
- **Motion** follows the prototype: a page rises in when a view shows it, a tab opened while the app runs grows in, the side peek slides in, the breadcrumb fades when the page changes, and menus, dialogs, toasts and the floating sidebar animate in. Closing is instant. With Windows' "Show animations" off (`prefers-reduced-motion: reduce`), one rule in `styles/base.css` ends every animation and transition at once, BlockNote's and Mantine's included.

### 9.4 Spellcheck

Decided 2026-12-10 (PLAN P13.6), after checking Electron 45 on Windows 11:

- **Who checks.** Chromium on Windows checks with the **Windows spell checking API** for every language Windows has installed (English and Vietnamese on a Vietnamese Windows): no dictionary files, nothing downloaded. For any other language Chromium would download a Hunspell dictionary from Google's servers. MyNote never lets it: the download address (`setSpellCheckerDictionaryDownloadURL`) is a folder in the profile (`file:` URL), so those languages fail at once and the Settings section marks them "Not installed in Windows", with where to add them in Windows. MyNote ships no Hunspell dictionaries, so no dictionary license applies.
- **Setting.** Settings › Spellcheck: on or off, and the languages (Electron's list of 57 codes, named by `Intl.DisplayNames`; at most 8; at least one). Kept per device under `spellcheck` in `settings.json` (`main/spellcheck.ts`), applied to the default session before the window opens. Without a setting it is on, with English (US) and the computer's own languages that Electron knows, one of each language (`vi-VN` → `vi`; `en` adds nothing to `en-US`). Setting the languages turns checking on again in Electron, so they are set before the on/off state. A language's state (ready, not installed, still loading) comes from the session's `spellcheck-dictionary-initialized` and `-download-failure` events.
- **Personal dictionary.** Chromium's own, in the profile (`Custom Dictionary.txt`): Add to dictionary in the right-click menu, Remove in Settings. Windows' user dictionaries are not touched.
- **The right-click menu on text.** Only Chromium knows the misspelt word and its suggestions (the renderer's `webFrame.isWordMisspelled` answers false with Windows' checker), and only for a right-click the page does not cancel. So the main process passes Chromium's `context-menu` event to the renderer (`mynote:text-menu`, `textMenuEvent`), which draws MyNote's own menu (`shell/text-menu/TextMenu.tsx`): suggestions (at most 5, or "No suggestions"), Add to dictionary, then Cut, Copy, Paste, Paste as plain text and Select all; selected text that cannot be edited gets Copy alone; nothing else gets a menu. A web link in the editor's text no longer cancels the right-click: the page notes the link and its menu (P12.1) opens with the spelling items above it. Menus the page draws itself (mentions, bookmarks, tabs) still cancel it. The commands run on the focused page through the main process (`edit.run`: `webContents.cut()` and the like; `spellcheck.replace`: `replaceMisspelling`) after the focus goes back to the text, so they act as the keys do (MyNote's clipboard handlers included).
- **Text already on a page.** Chromium checks text as it is typed, and checks the whole editable root while idle only after a press the page lets through (its "cold mode"). ProseMirror 1.44 handles presses itself (it cancels `mousedown` and places the caret by script), so without help nothing saved before would ever be underlined; nothing a page can do from script starts that check (toggling `spellcheck` or `contenteditable`, focus, edits, `Selection.modify`, and even `selectAll` or arrow keys sent from the main process were tried). So the press that brings the focus into an editor, and the first press on each editor, is left to the browser when it is a plain left click in text (`editor/spellcheck-click.ts`, a `handleDOMEvents.mousedown` that skips ProseMirror's handling): ProseMirror reads the caret as it reads any selection change, and Chromium checks the page. Links, inline nodes, tables, modifier and multiple clicks stay with ProseMirror, whose mouse handling runs their click handlers.
- **Where.** Prose: paragraphs, headings, lists, quotes, callouts, toggles, table cells and the page title. Not code blocks, inline code or equations (their node views and the code mark are drawn with `spellcheck="false"` from the specs, `editor/no-spellcheck.ts`), nor the search, page picker, address and find boxes. Web tabs and player windows: off (`spellcheck: false` in their pages), not offered.

---

### 9.5 Keyboard shortcuts

Decided 2026-12-19 (PLAN P13.9), from the user's request to change keys in Settings:

- **What can change.** The app-wide commands only: tabs (new, close, reopen, next, previous, by position, last), search, back and forward, Journal today, the sidebar, the web tab's address bar, lock now, Settings, find (open, next, previous), zoom (in, out, actual size), translate and collect. One table holds them (`SHORTCUT_COMMANDS` in `shared/shortcuts.ts`): label, group, default keys, the kind of tab they act in and what happens to the key in a web page. Keys that edit text and blocks, keys inside dialogs, menus and boxes (Escape, Enter, arrows, the find box's Alt+C/W/A), the Journal's Ctrl+Alt+←/→ and the web tab's reload and stop stay as they are.
- **Chords.** A key is stored as modifiers in a fixed order and the key's `code`, its place on the keyboard: `Ctrl+Shift+KeyX`, `F3`, `Alt+ArrowLeft`. `code` does not change with Shift (`key` turns `1` into `!`), so Ctrl+Shift+1 stays itself; an event without a code (a synthetic one) is read from its `key`. The Windows key counts as Ctrl, as before. A chord needs Ctrl or Alt, except on a function key, and may not be one of the fixed keys (`FIXED_CHORDS`: copy, paste, undo, bold and the other editing keys, Ctrl+Shift+H (the last text or highlight colour used, as in Notion; yellow before any, `editor/highlight-shortcut.ts`), BlockNote's Turn into keys, moving blocks, word and paragraph moves, Alt+F4, reload, the developer tools), so a changed key never takes them away.
- **One key per command.** Commands keep their several default keys (Ctrl+K and Ctrl+P, F3 and Ctrl+G, the zoom keys on the number row and the keypad) until changed; a changed command has one key or none. Pressing a key another command uses offers to move it ("Ctrl+K is used by Search. Use it for Journal: today instead?"): accepted, the other command loses that key and keeps its others. Two commands may share a key only when they act in different kinds of tab: the address bar (web tabs) and Lock now (note tabs) share Ctrl+L. Reset puts a command back to its defaults and takes them from whoever had them; Reset all removes every change.
- **Stored** for this device under `shortcuts` in `settings.json`: only what differs from the defaults (`{ "search": ["Alt+KeyS"], "today": [] }`). The main process keeps them (`main/shortcuts.ts`); operations `shortcuts.get` and `shortcuts.set` (the whole set, validated: known commands, valid chords, no shared key). A broken value means the defaults.
- **Where keys are read.** The renderer's app-wide handler (`shell/App.tsx`, a capture listener on the window) turns a key press into a chord and runs the command it names for the active tab's kind (`services/shortcuts.ts`). A web tab's page is its own `WebContents`, so its keys reach the main process first (`web-tabs.ts`): with the same table, it carries out zoom, back, forward and translate for that page, passes the tab, search, sidebar, settings, address and find keys to MyNote's window (the renderer replays them, `code` included) and leaves every other key to the page, as before (Journal today and collect stay the page's). Labels beside commands (tooltips, menu hints, `Kbd`, the texts naming the collect, translate and lock keys) read the keys in effect and leave the key out when a command has none.
- **Settings › Shortcuts** lists the commands by group with their keys. A click on a key waits for the next key pressed ("Press keys…", then the held modifiers); while it waits, every key goes to it, and the app-wide handler leaves keys alone (`setRecordingShortcut`). Escape, a press elsewhere or leaving the window gives up. A refused key says why under the row.

## 10. Media and web previews

- Paste a screenshot or files, drop files, or `/image` / `/file`: stored as assets and inserted as blocks in one undo step. Images (by their bytes, §6.9) become image blocks, everything else file blocks. A paste that carries text next to a picture of it (Word, browsers) pastes the text. `/image` and `/file` open the system file dialog in the main process, which hands the path to the worker; pasted and dropped files travel as bytes over the bridge (≤ 100 MB).
- Pasting a lone link inserts it as a link and offers, in Notion's order, **Mention**, **Embed video** (YouTube only), **Bookmark** and **URL**, with Mention highlighted. The focus stays in the editor: ↑/↓ move, Enter applies, Escape or URL keeps the link, and any other key keeps it and types. Nothing is fetched until one is chosen. Over selected text, the link goes on that text and no menu opens; in a table cell the menu offers only **Mention** and **URL** (a cell holds text, not blocks; the mention goes in the cell, found again by address if rows or columns moved meanwhile). Mention replaces the link with a web mention; Bookmark and Embed replace the line when the link was all it held, or go right after it. A Notion paste carries link mentions (`lm` records: address, title, author, site, description), which become web mentions with no fetch.
- A mention's preview also stores the site's icon: the first non-SVG icon the page's head names (`<link rel="icon">`, Apple touch icons), else `/favicon.ico`, under the same rules as preview images (ICO counts as an image for this). The main process keeps fetched icons' bytes by origin while it runs, so many mentions of one site fetch its icon once (bytes, not asset IDs, which belong to one workspace). YouTube's mark is drawn by the app.
- **Turn links into mentions** (PLAN P11.11). Notion's HTML and Markdown exports write a link mention exactly like a pasted address (`<a href="X">X</a>`), so imported mentions arrive as plain links and no import can tell them apart. A link whose text is its own address (as written, decoded, or without a final slash; `bareLinkAddress` in `@mynote/model`) is taken for one; a link with words of its own stays a link. Table cells are included: `bareLinkAddresses` and `replaceBareLinks` read a table's content (the stored grid or the editor's `tableContent`) cell by cell and keep its shape and IDs. On the open page (page menu) the previews are fetched and every link changes in one editor transaction (one undo step). On the whole workspace (Import menu) the worker counts the bare links outside the trash (`findBareLinks`), the person confirms (a backup is offered), the renderer fetches previews 4 at a time and hands them to the worker in batches of 25 (`mentionBareLinks`, one transaction each, patching open pages), so a cancel keeps what is done; failed addresses stay URLs and are listed, and a second run finds only those. The Journal's blocks count, each week standing for a page (they have no page above them, and were skipped until 2026-12-16); both operations take an optional `rootId` that keeps them to one subtree, which the Journal's ⋯ menu uses.
- The fetch runs in the main process with only the URL: no cookies, no referrer, no note content. It refuses IP literals, single-label and `.local` names, and DNS answers on loopback, private, link-local, CGNAT, multicast, documentation and other reserved ranges. Every answer must be public, not just the first. IPv4-mapped, NAT64, 6to4 and Teredo IPv6 forms are refused whatever they embed. The connected socket's address is checked again, and every redirect (at most 3) goes through the same checks. A page is read up to 1 MB (its head is enough); one deadline of 8 s covers redirects and the body. YouTube uses oEmbed. The preview image (≤ 5 MB, accepted only if its bytes are an image) is stored as an asset; a preview whose image fails keeps the rest.
- A failed preview keeps the URL and shows a notice; nothing remote is ever loaded to display a stored preview. **↻** on a bookmark or embed fetches again, on request only.
- **Play** on an embed opens YouTube's privacy-enhanced player in a separate window with an in-memory session, no preload (no app bridge), only the fullscreen permission, and other links sent to the default browser. YouTube refuses to play without a referrer, so the player sends its own origin (`https://www.youtube-nocookie.com/`), never anything of the app's.
- Clicking a bookmark, an embed's title, a web mention (or its card) or a web link in text opens it in a **web tab** in front; Ctrl+click opens the default browser (http and https only); the middle button opens a web tab behind, which starts loading at once.
- **Web tabs** (PLAN P12.2, design/web-tabs.html). Each web tab's page is a `WebContentsView` in the main window (`src/main/web-tabs.ts`) with `sandbox`, `contextIsolation`, no preload and no Node, in one session shared by all web tabs and nothing else: partition `mynote-web` without `persist:`, so cookies, storage and the cache live in memory and are gone when MyNote quits. That session refuses every permission (the external-protocol `openExternal` one included) except full screen, which video players need: a page in full screen puts the window in full screen and its view over the whole window, above MyNote's page; Escape, the page's own button, showing another tab or closing the tab puts both back (Electron leaves a view's bounds and Escape to the app). Hidden test windows cannot go full screen (`fullscreenable: false`), so a page's full screen never puts them on the screen. The session also cancels downloads, and lets pages request only `http(s)`, `ws(s)`, `data:` and `blob:`; main-frame navigations and redirects to anything but http(s) are refused (`file:` links from web pages are stopped by Chromium itself), and `window.open` and target-blank links become web tabs. Certificate errors fail the load with no way past. Its user agent is Chrome's without the app's or Electron's tokens. The renderer draws the tab, the bar (back, forward, reload or stop, start page, the address with the host in full and the rest faded, Copy link, **Open in browser ▾**, which lists the browser profiles of §10's link menu (the default browser when none is found), ⋯ with Clear private data), the start page (`StartPage.tsx`: the address box and the saved sites, P12.3; ★ in the address saves or edits the page, `SiteDialog.tsx`) and MyNote's own error page; it tells the main process where the page goes (`web.show` with the box's bounds, followed with a `ResizeObserver`) and which tab is shown. Statuses (address, title, icon as a data URL fetched through the web session, loading, back/forward, error) come back on `mynote:web-tab`. The view is native and covers anything the renderer draws, so the bar's menus (Open in browser ▾, ⋯) are native menus the system draws above it (`menu.popup`, `src/main/native-menu.ts`, `services/native-menu.ts`; a page playing video goes on playing), and while a dialog, an HTML menu or the floating sidebar is open (`ui/covered.ts`), the renderer asks for a snapshot (`capturePage`, JPEG), shows it in place, and only then hides the view (a hidden view captures nothing). Keys MyNote needs (Ctrl+T, W, Tab, 1–9, L, K, P, comma, backslash) are taken from the page in `before-input-event` and replayed in the renderer; Alt+←/→, F5, Ctrl+R and Escape while loading act on the page directly; Ctrl+L in a web tab edits the address instead of locking. At most 4 web tabs keep a live page; older hidden ones are unloaded and load their address again when shown. A reload of the window (locking, switching workspaces) closes every web tab. Bridge operations: `web.show`, `web.navigate`, `web.command`, `web.close`, `web.snapshot`, `web.clearData`. Typed text (`readTypedAddress`, `@mynote/model`): an http(s) address opens as typed, a bare domain gets `https://` (localhost and IP addresses `http://`), words search the web, and any other scheme is refused with a notice.
- **The link menu** (PLAN P12.1). Right-click on a web mention, a bookmark, an embed or a web link in text: Open in browser, **Open link as ▸** each profile of the computer's Chromium browsers (Chrome, Edge, Brave) and their private window, Copy link; a mention adds Refresh preview, Show as ▸ URL / Bookmark / Embed video (the block goes below the line, or in its place when the mention was alone; in a table cell only URL), and Remove link (its title stays as text), each one undo step. A mention's card and a bookmark's or embed's hover tools have Copy link, which shows "Copied" for a moment. The main process reads each browser's `Local State` (`%LOCALAPPDATA%\<vendor>\User Data`) when the menu opens: profile names (the person's given name before the profile's own, never the account email), colours and the Google photo (a PNG of at most 512 KiB, as a data URL). The renderer gets names, pictures and one-time tokens (`links.browsers`); `links.openIn` takes a token and an http(s) address and starts the browser's executable (found in Program Files, `%LOCALAPPDATA%` or the registry's App Paths) with `--profile-directory=<folder>` or the private switch, then the address as its own argument, no shell. Nothing about the profiles is stored. Without a browser or a readable `Local State`, Open link as is not shown.
- Test builds only (ignored when packaged): `MYNOTE_E2E_FAKE_WEB` points previews at a local server that receives the original URL in its path. In hidden test windows, web tabs answer every http(s) request from that server too (the web session's `protocol.handle`), or refuse it when it is not set, and allow sockets only to this computer, so no test reaches the web. Hidden test windows read browser profiles only from `MYNOTE_E2E_BROWSERS` (a stand-in for `%LOCALAPPDATA%`), never the computer's own, and record what they would open (`__mynote.openedInBrowsers`). The address checks still run on the original URL. Player windows opened from hidden test windows refuse every request, and web links those windows ask to open are recorded (`__mynote.openedLinks`) instead of reaching the computer's browser.

---

## 11. Import, export, backup

### 11.1 Notion clipboard

Parse `text/_notion-blocks-v3-production` and `text/_notion-text-production` defensively: payload ≤ 8 MiB, ≤ 2,000 roots, ≤ 20,000 records, depth ≤ 64; never throw on bad input. Output: a block fragment, a provenance list (source ID → local ID), asset requests and issues with codes `reference-only`, `missing-child`, `missing-asset`, `unsupported-type`, `invalid-payload`. If structured data is missing or invalid, fall back to sanitized HTML, then plain text. An incomplete paste shows a dismissible **Paste report**.

The parser lives in `packages/import` (P4.7). Its fragment goes through the same steps as an in-app paste: new IDs, remapped links, then the registry's checks (`validateFragment`, which leaves out invalid blocks and reports them). How it maps Notion types:

- **Text types.** Text, headings (`toggleable` → toggle heading), lists, to-dos, toggles, quotes and callouts (icon from `format.page_icon`) map to their MyNote types, with block colors, inline styles, links and dates; dividers and code (language, "Wrap code") too.
- **Mentions.** A page mention becomes a mention when its target is in the paste (or in migration mode), and otherwise its title as text. People become "@someone".
- **Tables** keep header flags and widths.
- **Columns** (`column_list` with its `column` records) become a column list, widths from `format.column_ratio`; a column with no blocks is left out, and with fewer than two left the blocks follow one another. A column copied on its own pastes as its blocks.
- **Databases** (`collection_view`, `collection_view_page`) become a placeholder with a `reference-only` issue (A11).
- **Media** (images, files, video, audio) become placeholders with `missing-asset` and an asset request, until P6.
- **Equations** (`equation` blocks, and the `e` annotation in rich text) become block and inline equations.
- **Everything else** (pages, embeds) becomes a fallback block that keeps its readable text and children.

Notion's block records are read in both known wrappings (`{ value }` and `{ value: { value, role } }`).

The test fixtures in `tests/fixtures/notion/` were written by hand after these shapes, not captured from Notion. Development builds offer **Capture next paste** in the slash menu, which saves a sanitized sample to `<profile>/clipboard-samples/`: IDs replaced consistently, and people, workspace records, emails and signed URLs removed.

### 11.2 Files

- **Notion HTML export (ZIP or folder).** ZIP entries are read in memory one at a time, never extracted by name; absolute, drive-letter and `..` names, encrypted entries and unknown compression are refused; each entry and the whole archive are bounded (size, count, expansion ratio, CRC). HTML is parsed by a tolerant parser whose tree is only read (scripts, styles, iframes dropped).
  - The reader and parser are `@mynote/import/files`, which uses Node and runs in the data worker; the renderer may not import it. The ZIP reader has no dependency (Node's `zlib`), reads through random access so a large export is never loaded whole, and checks the whole central directory and every local header before reading an entry: names (traversal, absolute, drive letter, UNC, control characters, depth 64, duplicates as Windows folds case, a local header naming another file), encryption, method (stored or deflate), counts and sizes (100,000 entries, 512 MiB per entry, 16 GiB in all, ratio 200 above 1 MiB), overlapping entries, then size and CRC after inflating. ZIP64 and code page 437 names are read.
  - HTML goes through parse5 into plain read-only objects without recursion: scripts, styles, frames, objects, SVG, MathML and comments dropped, nesting cut at 256 levels and a million nodes (flagged), files over 64 Mi characters refused.
  - Notion's export (checked against a real one): every file at the top level of the ZIP, whatever the page nesting; attachments under their own names; record pages carry typed values (`<time datetime>`, checkbox state, select colours, linked page IDs) while the CSV carries display text; most block details sit in `data-notion-*` attributes (callout icon and colour, highlight colour, equation source, code language, page mention target).
- **Two passes.** Pass 1 inventories every page (source ID, title, parent). Pass 2 converts bodies with links, subpages, records and attachments resolved against the inventory. IDs derive from the import run and source ID, so references resolve in any order.
  - As built (P8.2): **Import** in the sidebar → Notion export (HTML, ZIP). The main process shows the file dialog and passes the path to the worker (an internal operation, so the renderer never names a path). The worker converts with `planNotionImport` and writes with `writeImport`, which checks every block against the registry (containment, props, content, record values against the database) and writes the blocks, an `import_runs` row holding the report and `import_origins` in one transaction; one invalid block refuses the whole import. Attachments are stored as assets while pages convert, before that transaction; an asset no block uses is kept, as always (§6.9).
  - Parents come from subpage blocks (a `link-to-page` figure whose ID is the page's own), database rows, then folders. Imported pages go at the end of the top level; the first one opens.
  - Mapping: text blocks, lists, to-dos, toggles, toggle headings, simple tables, images, files, bookmarks, YouTube embeds, subpages, databases, quotes, dividers and code map to MyNote types, and so do callouts and block and inline equations (`data-notion-equation`, `data-notion-inline-equation`; §7.4); tables of contents become fallback blocks (as for a paste, §11.1); column lists become columns (§7.4). Links to pages or blocks in the export become mentions; links elsewhere in Notion keep their text.
  - Database property types come from the record pages' property rows, values from their typed markup (never the CSV's display text). Status groups follow Notion's default colours (gray To-do, green Complete, others In progress). Dates keep their first day; a record's Created time becomes its `created_at`.
- **Databases** get property types from the export's property rows (text, number, select, multi-select, date, checkbox, URL map directly; status becomes select or status; relations, formulas, rollups and others keep their displayed text and are reported). Views, filters and relation targets are not in Notion's export; each imported database gets one Table view.
- **Markdown** nests pages by folder and resolves links between files. **CSV** asks the user for the title column and each column's type (nothing is inferred); values that do not fit are left empty and counted.
  - As built (P8.3): **Import** → Markdown files (.md or a ZIP of them), Markdown folder, CSV as a database. Every importer produces the same plan (`plan.ts`: blocks with derived IDs, origins, report) for `writeImport`.
  - Markdown is read with marked's lexer (GitHub tables, task lists, strikethrough). A folder next to a page of the same name holds its subpages; several top-level pages go under one page named after the folder or ZIP. Titles: front matter, else a leading `# heading`, else the file name. Relative links, links from the top (`/…`) and `[[wiki links]]` to files in the import become mentions; images and attachments next to the files become assets; web images stay links. Code, quotes and dividers map to their types; GitHub alerts (`> [!NOTE]`) become callouts; `$$…$$` on lines of its own is a block equation and `$…$` in text an inline one (lexer extensions, `markdown-math.ts`, with Pandoc's rule that keeps prices as text: no space inside the dollars, no digit after the closing one).
  - Folders on disk are listed without hidden entries, links or junctions, and every read checks the file's real path against the folder's, so nothing outside the chosen folder is read. Loose files come from one folder; their images are found beside them.
  - CSV: the delimiter (comma, semicolon, tab) comes from the header, the encoding is UTF-8 or else Windows-1252. The dialog also asks how dates and numbers are written (the decimal separator is suggested from the delimiter). The main process keeps the chosen file and gives the renderer a token for it. The file becomes a page holding the database; empty rows are left out.
- Everything from one import is written in one transaction. The report lists unresolved links, missing files, read-only blocks, properties kept as text, invalid values and skipped files.
- **Repair from a Notion export** (PLAN P11.10; Import menu). Imports made before a mapping existed lost what the export had: inline equations were stored as inline code (which cannot be told apart from real code by what is stored) and image widths were dropped. The person chooses the same export again; `readNotionExportFacts` (`@mynote/import/files`) reads only its HTML and lists, per Notion block ID, the inline equations in the block's own text (not inside links, which keep code) and each image's width, and `repairFromNotionExport` (store) finds the imported blocks through `import_origins` and, in one transaction, turns code runs whose text is one of that block's equations (each used once) into equations and gives images without a width the export's. Since P11.12 it also turns a paragraph that holds only an embed's address (the export writes embeds such as Google Docs and Sheets as `div.source` text with no link) into a bookmark, or an embed for a YouTube video, and gives a page imported without an icon Notion's built-in icon as an emoji (below). Nothing else changes; a second run finds nothing. Open pages are saved first and patched after (§8.5). On the user's workspace: 483 of the export's 522 inline equations (the other 39 are in blocks that were never imported) and 2,132 image widths, in about 0.5 s after 1.8 s of reading.
- **Links and icons from Notion** (PLAN P11.12). One rule for any imported web address (`webLinkBlock`, `@mynote/model`): a YouTube video becomes an embed, any other http(s) address a bookmark (title and description kept), nothing is fetched. The Notion export uses it for embed figures (`div.source` text) as well as linked sources; Notion paste for `bookmark`, `embed`, `drive` and `video` records (a video only on YouTube: Notion's own uploads have addresses that expire, so they stay placeholders). Page icons are text: Notion's built-in icons, which the export names by an image on Notion's servers (`…/icons/<name>_<colour>.svg`), become the closest emoji from a table of common names (`notion-icons.ts`); an icon with no close emoji or an uploaded image is left out and reported (`icon-dropped`).

### 11.3 Native archive (complete export)

A ZIP with `manifest.json` (format, version, counts, SHA-256 of every file), `blocks.jsonl` (every row, including trash), `assets/<sha256>` and `origins.json`. Opening it creates a **new** workspace folder with all IDs and timestamps kept, after verifying every checksum. Markdown export of a page is a convenience format, not a backup.

- As built (P8.4): `manifest.json` (written last) lists every other file with its size and SHA-256, the counts and the block files in order; `meta.json`; `blocks/NNNN.jsonl` (chunks of 20,000 rows or 64 MB, so no entry nears the reader's limits); `assets.jsonl`; `imports.json` (import runs and origins); `sites.json` (saved sites, from archive version 2; a version 1 archive opens with none); `history/NNNN.jsonl` (the edit history in chunks like the blocks, from version 3; an older archive opens with none); `assets/<sha256>`. Derived data (text, search text, links) and applied batches are not archived.
- Export reads every row in one transaction after the window's edits are saved, and writes to a `.partial` file renamed when complete.
- Opening checks the whole archive (ZIP limits, manifest, exact file list, checksums, shapes, counts, assets) before writing anything, then the store checks each block against the registry, writes the asset files (hashes checked again), inserts the rows with foreign keys deferred to commit, derives links and search text, and runs the workspace check (§6.11). A failure leaves the chosen folder as it was. The workspace ID is kept too: an archive is the same workspace (unless that ID is already known on this device, §11.4).
- **Switch to it**: the main process saves the window's edits, restarts the worker on the new folder (back on the old one if it does not open), records `workspaceDir` in `settings.json` and reloads the window.

### 11.4 Backup and restore

- **Back up now**: `VACUUM INTO` a new folder while the workspace stays open (never the online backup API, which refuses an encrypted source; `VACUUM INTO` keeps the copy encrypted with the same key), copy assets verified by hash, write `backup.json` (with checksums) last.
- **Restore**: verify checksums and SQLite's integrity check, copy into a new folder, open it once (migrating if older), and offer to switch to it. The current workspace is never replaced.
- A backup of a locked workspace stays encrypted and opens with the same password or recovery key (4.3).
- As built (P8.5): a backup is a folder `MyNote backup YYYY-MM-DD HH-mm` (written as `.partial`, renamed when complete) holding `mynote.sqlite` (the `VACUUM INTO` copy, switched to a single file with no journal and checked by SQLite), `assets/<xx>/<sha256>` for the files its `assets` table names, and `backup.json` (format, version, app, time, workspace ID, newest migration, counts, size and SHA-256 of every file). An asset file missing or damaged in the workspace is left out and reported.
- Restore checks the manifest and every file's size before writing, hashes every file again as it is copied, runs SQLite's integrity and foreign-key checks, refuses a copy from a newer schema or one that does not match its manifest, opens it once (migrating) and runs the workspace check (§6.11). A failure leaves the chosen folder as it was.
- **Workspace identity.** A restored backup or opened archive keeps its workspace ID unless that ID is already known on this device (the open workspace or a recent one); then the copy gets a new ID, so two copies never share tabs or `mynote://` links.
- **Workspace menu.** The sidebar's workspace name opens a menu of the default workspace and recently opened ones (`recentWorkspaces` in `settings.json`, folder and ID, ten at most), named to the renderer by one-time tokens. Switching uses the path of §11.3; the default workspace is stored as no `workspaceDir` at all.

---

## 12. Quality

### 12.1 Tests

- **Unit**: codecs round-trip for every block type; ordering keys; dirty-set → batch builder; registry validation; Notion clipboard parser on sanitized fixtures; view query semantics.
- **Integration** (temp workspace): apply-changes idempotency, validation failures, cycles, soft delete/undo/restore, trash and purge, links and backlinks, search rules with Vietnamese examples, migrations from every earlier schema version, backup/restore, archive round trip, import fixtures, crash safety (kill the worker after an acknowledgement; the write survives).
- **E2E** (Playwright driving the built Electron app with a temporary profile): one spec per area (editing, selection, pages, tables, databases, media, search, import/backup). Test windows open off-screen, transparent and outside the taskbar so runs do not disturb the desktop; native dialogs are mocked.
- **Manual Windows checklist** ([RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md)): real clipboard from Notion, Excel and Word; Telex/VNI; mouse drag and drop; deep links from outside the app; the packaged installer; real sleep and screen lock; a visible-window pass in both themes; the real web.
- **License notices**: the build lists the npm packages each bundle actually contains and writes `THIRD-PARTY-NOTICES.txt` (name, version, license and its text) with the native SQLite driver; the installer puts it next to Electron's and Chromium's notices.
- Automated paste events are synthetic (`isTrusted: false`) and never count as evidence for native clipboard behavior.

### 12.2 Performance budgets (measured on the user's machine, recorded with hardware)

| Operation | Budget |
|---|---|
| Apply a batch with one changed block | ≤ 5 ms in the worker, history and `block_topics` writes included (§14.1, §14.3) |
| Open a page with 2,000 blocks (store + tree build) | ≤ 50 ms; first paint ≤ 300 ms |
| Sidebar with 1,000 pages | ≤ 20 ms |
| Search over 100,000 blocks | ≤ 50 ms |
| Database view over 1,000 records (filter + sort + first 50) | ≤ 30 ms |
| Typing latency | No visible delay with a 10,000-block page open: 95% of key presses reach the next frame within 100 ms and no task blocks the page for 200 ms or more |
| Cold start to editable page | ≤ 2 s |

Synthetic fixtures: 100 pages / 10,000 blocks, one 10,000-block page, one 1,000-record database.

Journal (§14.3), on a Journal fixture of three years of writing: 156 weeks, about 20,000 blocks, 100,000 history rows, 50 topics in three levels, and one tagged page with 300 sub-pages.

| Operation | Budget |
|---|---|
| Open the Journal view (current week editable, the next ones drawn) | First paint ≤ 300 ms |
| Typing in a week of the Journal view | As typing latency above |
| Scrolling the Journal view across 20 weeks | No task blocks the page for 200 ms or more, weeks turning into editors included |
| Edited pages for one day | ≤ 50 ms in the worker |
| Topic view, a top-level topic with its sub-topics, first four weeks of results | ≤ 50 ms in the worker; first paint ≤ 200 ms |
| Duplicate a 2,000-block page with history on | Recorded against history off; no budget yet |
| History size after three years | Recorded |

As measured (P10.2): the store rows by `pnpm bench`, the in-app rows by `pnpm bench:e2e`, both on the same laptop (PLAN.md P10 Evidence). Test windows are off-screen, where Windows gives no steady vsync, so the in-app measurements run without vsync; a visible window can be up to one frame (17 ms) slower, which the manual checklist covers. Opening a 2,000-block page misses its first-paint budget: loading and converting take about 100 ms, and BlockNote then renders every block before the first frame. Meeting it needs the progressive or virtualized rendering of §3.7, an open decision (§15).

---

## 13. Order of work

The work is split into phases P1–P17 (bootstrap, block store core, pages and links, editing parity, databases, media, search, import/export/backup, password lock, release validation, Notion parity, then links and web tabs, desktop app basics, the Journal, English study and translation, AI access and user-defined blocks). The phases, their tasks, completion criteria and progress are tracked in [PLAN.md](../PLAN.md), not here.

---

## 14. Future work

### 14.1 Block history and blame (Next tier)

History is kept **per day**: at most one row per block per local day. Typing one paragraph is dozens of saves, so a row per save, or per few minutes, grows with typing; a row per block per day grows only with the blocks touched, and the Journal reads by day anyway (14.3).

- `block_history` (`block_id`, `page_id`, `day`, `kind`: created | changed | deleted, `before`), indexed on `(page_id, day)` and `(block_id, day)`. Written by apply-changes and the page operations in the same transaction, the first time a block is touched that day; later changes that day only update `kind`. A block created that day stays created; created and deleted the same day leaves no row.
- `before` is the block's row (type, parent, sort key, props, content) as it was before that day's first change; empty for a block created that day. A move is a change (parent or sort key).
- `page_id` is the nearest page or Journal week at the time of the change, so a deleted block still counts for its page, and a block in a sub-page counts for the sub-page only. Editing a child never writes a row for its parent: a block does not store its children.
- `day` is the local date of the computer that wrote the change.
- Not recorded: UI-state props (`open`), imports. Purging a block deletes its history. Archives, backups and restores carry the table; `checkWorkspace` checks it.
- Expected size: about 100 blocks touched a day, 30,000 rows and 10–30 MB a year (checked against the Journal fixture, 12.2).
- Limit: changes within a day are not kept (text written in the morning and deleted in the afternoon is lost); blame is by day.
- Enables: the Journal's Edited pages and topic activity (14.3); a block's versions by day; a whole page as it was at the end of any day (each block from the `before` of its first row after that day, else as it is now); later, a **blame mode** that tints blocks by the day they last changed, and restoring a block.
- Split, copy and duplicate can record "derived from block X" so history follows content across new IDs.
- Built in P14, as far as the Journal needs it; blame and restore come later.
- As built (P14.4): `packages/store/src/history.ts`, table `block_history` with primary key `(block_id, day)` and indexes on `(page_id, day)` and `(day)` (Edited pages reads a whole day). Recorded: editor batches and every page operation that changes an existing block or makes one (create, rename and layout, move, duplicate, trash, restore, Turn into → Page, databases and records, a week's title, Repair from a Notion export, Turn links into mentions). Not recorded: imports, the Journal and its weeks being set up, the starter page, upgrades at open, and the purge's moving of a page out of an expired block, none of which is the person writing. A change is recorded unless only UI-state props differ (`open`; settings such as a page's layout or an image's width are recorded). The page is taken after the change: the block itself when it is then a page, database or week (a rename counts for the page, a block turned into a page for the new page), else the nearest one above; a block moved to another page counts for the new one, and a block's row for the day follows it to the page it is in after the day's last change. A block with no row today whose `created_at` falls on the same day is recorded as created, so a block deleted and brought back by undo the same day stays created. A duplicated page writes its rows in multi-row inserts. Purging deletes the rows of the purged blocks and the rows counted under a purged page. Reads: `editedPagesOn(day)` (added, changed and removed by page) and `pageHistory(pageId, { from, to })`. Operations take `history: false` for measurements only (`pnpm bench`).

### 14.2 Others

- Linked database views (`database_view` block), Board/Gallery/Calendar, relations and rollups.
- Merge-mode import that updates earlier imports through `import_origins`.
- Multi-device sync: the per-block change batches are already the unit to replicate; a CRDT layer per page can be evaluated then.

### 14.3 Journal (Next tier)

Weekly writing with real dates, read back by week, month, year and topic, plus a record of which pages were edited each day. It replaces the hand-built Notion layout (year page → month toggles → a database of weeks → a 7-row table per week, with big items as toggles under the table), where the structure is rebuilt by hand every month, weeks are cut in two by month boundaries, and the several thoughts written for one day share one table cell, so none of them can be tagged.

**Structure.** One Journal per workspace; the writing is ordinary blocks, the week is the unit of editing, and only weeks and days are stored.

```
journal (one per workspace)
 └─ journalWeek 2026-12-14            one editor
     ├─ free blocks: the week's big items, read first
     ├─ journalDay 2026-12-14         date on the left, blocks on the right
     │    └─ free blocks
     ├─ journalDay 2026-12-15
     └─ … (seven days)
```

- **`journal` block**: created with the workspace (and at open for workspaces made before it), under the workspace root. It is not a page: the sidebar shows it as a fixed entry beside Search, and it cannot be moved, duplicated, trashed or created twice. `props`: `{ topics }` (below). Weeks start on Monday.
- **`journalWeek` block**: `props.weekStart` (the Monday, ISO date), unique in the Journal; an optional `props.title` of the user's own. The heading "Week 51 · 14–20 Dec 2026" is computed. A week is edited in one editor rooted at it (8.1). Its children are free: blocks of any type in any order (the week's big items, toggles, mentions of pages, columns) and its `journalDay` blocks. Week-level blocks belong to the week, blocks inside a day to that day.
- **`journalDay` block**: `props.date`, inside its week and unique in it; only under a `journalWeek`. A BlockNote layout block (`layoutOnly`): its frame draws the date in a label column and its children in the slot beside it. Its children are ordinary blocks. BlockNote removes a layout block with its last child and unwraps it on Backspace at the start of its first block, so the editor guards days (`editor/journal-days.ts`): Backspace at the start of a day's first block and Delete at the end of its last do nothing, and a day an edit removes anyway comes back with its ID and date and one empty block in the same transaction (one undo step; the store never sees it deleted). A day has no handle or block menu (the side menu draws nothing for it), and days stay in date order below the week's own blocks: a day moved anyway (selected blocks dragged or moved by keys) goes back to its place, a block left between or after days goes to the end of the day above it, and a week with no block of its own above the days gets an empty one, all in the same transaction. A week stored out of order (before days lost their handle) is put right when its editor opens, outside undo history. The store does not check the order: a write refused mid-batch would make the week's saves fail, and a restore would refuse archives made before. The store does not require seven days: a renderer bug would otherwise make every save of the week fail. A day is `placeable: 'anywhere'`, since the week is the editor's root and no layout block can name it.
- **Weeks are set up, not built.** When the Journal view or Today reaches a week that does not exist yet, the worker creates it in one transaction: one empty block on top for the week's items, then seven days with one empty block each. Weeks the user skipped are not created; an empty past week shows a placeholder and is created when the user writes in it. Empty days stay stored and are skipped by the read-only views.
- **Months and years are not stored.** A week belongs entirely to the month and the year that hold its Thursday (four or more of its days), as ISO weeks do; it is never split. Date filters use each day's own date.
- **No pages or databases inside the Journal.** Weeks and days hold every ordinary block (text, toggles, callouts, code, equations, tables, media, bookmarks, embeds, column layouts) and mentions of pages, never a page or database block: a page in the Journal would be missing from the page tree, invisible to Edited pages, and would mix reference material into the daily record. Pages are not created from the Journal: inside it the slash menu and Turn into offer no Page or Database (`inJournal` on the week's editor), and a pasted or dropped page block becomes a mention of that page, in a paragraph of its own where the block would have gone (`pagesAsMentions` in `packages/model`). A cut page goes back where it was instead of to the trash; a page dragged from the sidebar onto a week lands after the block under the pointer, and is not moved.
- Containment is checked by the store, since `onlyIn` sees only the parent's type: one Journal, weeks only in it, days only in a week and within its dates, no duplicate week or day, no page or database anywhere under the Journal.

**Journal view.** A view of its own in a tab (not a page view), as drawn in `design/journal.html`: **one week at a time** (changed 2026-12-16; it showed every week newest first under month headings, which a converted journal of a hundred weeks made a long scroll). Above the week, a bar lined up with the editor's text holds the **month button** ("December 2026 ▾", the month of the week's Thursday) and, at the right where they never move, **‹ ›** for the previous and next week (Ctrl+Alt+← →), across month boundaries, from the oldest stored week to the current week or a later stored one. The month button opens a panel (`page/journal/WeekChooser.tsx`): on the left every month of that span, newest first under year headings, with its number of weeks (the current month marked); on the right the chosen month's weeks with their number, days, own title, first line and blocks written (from `journal.month`), a week nobody wrote in faded and saying so. A click on a month changes only the right side; a click on a week opens it (↑↓ through months, → into the weeks, Enter, Escape). The rules (the span, the steps, the months and a week's first line) are pure, in `page/journal/week-nav.ts`. Each week's heading is its number and days ("Week 51 · 14 – 20 Dec") and, beside them, its own title, typed in place and saved on Enter or leaving it (`journal.setWeekTitle`; Escape takes the change back, blank removes it). Today's day label carries a "Today" tag. A week nobody wrote in shows a line ("Week 48 · 23 – 29 Nov · nothing written") with **Write in this week**, which sets the week up and puts the caret in its own first block. The bar holds Today (beside the breadcrumb, as in the design); Weeks/Month/Year, Edited pages and Topics join it with P14.5–P14.7. A tab's view names the Journal's block ID as it names a page (`workspace.info` answers `journalId`), so history, saved tabs and reading positions need nothing of their own; the view never opens in the side peek. Only the week shown is a live editor, so a Journal of any length opens like one week. Going to another week is a step in the tab's history: `View.journalWeek` names the week shown (a link from the month, year or topic views names the week's block in the scroll anchor instead, and the view then names its week), and its scroll position the place in it, put back once the week's editor has drawn (the anchor, the week's block and how far its top was from the view's top, stands in when the two disagree, as for a tab saved while the view showed every week); a week reached with ‹ › or the panel starts at its top. The browser's scroll anchoring is off there (`overflow-anchor: none`).

- **The Journal's ⋯ menu** (`shell/view/journal-menu.ts`), in place of a page's, since the Journal is not a page: **Turn links into mentions in this week** (the week's editor, one undo step; off outside the weeks), **Turn links into mentions in the Journal…** (the workspace command kept to the Journal), **Manage topics…** and the zoom. A converted Notion journal's links are plain URLs like any imported link (§11, P11.11), so this is where they become mentions.
- **Today** (button and Ctrl+J) opens the Journal at the current week, setting it up if needed, with the caret at the end of today. With Journal tabs open, Ctrl+J goes to the one used most recently; with none, it opens one in front. The request waits (`page/journal/today.ts`) until a Journal view on screen takes it, since the tab may only be opening.
- **Several Journal tabs.** Each Journal tab is a view of its own, with its own position, mode (weeks, month, year) and back/forward history, saved per tab (`View.journalWeek`, the Monday of the week shown, and `View.scroll.mainAnchor`, the place in it) so it comes back after a restart. The tab's title names what it shows ("Journal · March 2026" when away from the current week). The month, year and topic views are modes of the same tab (P14.7); Edited pages shows in the weeks only, and Today goes back to the weeks first. Middle-click or Ctrl+click on the sidebar entry, or on a week in the month, year and topic views, opens another. One week is live in one editor at a time (one editor per subtree, 8.1): as for any page shown in two tabs, a hidden Journal tab is not kept mounted (P13.2) while another kept tab shows the Journal, so it rebuilds its weeks from the store when shown, at its saved place. Edited pages is one switch per device for every Journal tab. Topic views open in tabs the same way, several at once.
- **Edited pages** (a per-device switch, in `ui-state.json`): under each day, one row per page edited that day, with its icon, title, path and counts ("+5 added · 2 changed · 1 removed"). A click opens the page in the side peek with the blocks added and changed that day tinted, drawn as the reveal highlight is (a `<style>` rule keyed by `data-id`). It reads `block_history` by `(page_id, day)` (14.1): edits in the Journal itself and imports are not listed. Days before the history existed are approximated from `created_at`/`updated_at` and marked as approximate. As built (P14.5): the switch is `editedPages` in `ui-state.json` (`editedPages.get`/`set`, main process), in the Journal's bar beside Today. The Journal view reads `journal.editedPages` for the week shown while the switch is on, again on every workspace revision, when the window comes back into focus and every 10 seconds, so edits in other pages and in the side peek show up; each day's frame draws its rows below the slot, outside the editable content (`blocks/journal/EditedPages.tsx`). Listed: live pages and databases outside the Journal, with their path of pages and databases above, the most changed first. The day the history began is `history_since` in `meta`, set at open (the history's first day, or that day for a workspace with none); days before it are approximated from each block's `created_at`, `updated_at` and `deleted_at` (only a block's latest edit is known), imported blocks left out, and marked "≈ approximate". A click (Shift too) opens the page in the side peek, Ctrl or the middle button in a new tab; that view shows a bar ("Changes on Wed 16 Dec", how many added, changed and removed, ↑ ↓ through the tinted blocks in the page's order, × to hide) and tints from `history.dayChanges`; hovering a changed block shows its text before that day. Removed blocks are listed under the bar with their text rather than drawn in the page, since nothing is added to BlockNote's DOM. The tints belong to that view: closing it forgets them. Skipped weeks show no rows.
- **Read-only views** over the same data: month, year, topic, and "on this day". They render stored blocks statically, not as editors. As built (P14.7): a tab's `View.journal` names the mode (`{ kind: 'month', month: 'YYYY-MM' }`, `{ kind: 'year', year }`, `{ kind: 'topic', topicId, only?, range?, hide? }`; none is the weeks), validated with the saved session, so each Journal tab keeps its own mode, filters and history; Weeks / Month / Year in the bar, a month's arrows and month button and a topic's filters change the view in place, everything else is a step in the history, and a week opened from any of them is the weeks view anchored at that week. Stored blocks are drawn by `page/journal/read/StaticBlocks.tsx` (marks, links and mentions that open, web mentions drawn as in a page with their icon, card and link menu (`StaticWebMention`), lists, toggles that open for the view only, callouts, quotes, code, equations with KaTeX, tables, media, columns, and each block's topics as a chip); nothing is editable there. The month view (`journal.month`) has the weeks view's header: the month button, here opening the list of months alone, and ‹ › at the right (Ctrl+Alt+← →), both within the Journal's months; it shows the month's weeks newest first, each with its own blocks, then a line per day holding writing or edited pages (the text of the day's blocks, how many blocks were written and how many pages edited); a day or Open week opens the week. The year view (`journal.year`) counts weeks written, Journal blocks, pages edited and topics used, a square per day for the year's weeks (writing or Edited pages, shaded by the share of the busiest day; a day of a stored week opens it) and a row per month (opening the month). Counts leave out empty paragraphs and layout blocks; neither view sets a week up. "On this day" is not built.

**Topics.** A way of classifying across the whole workspace, defined in one place and assigned to blocks and pages anywhere, many to many.

- **Definitions** live on the `journal` block: `topics: [{ id, name, color, parentId? }]`, a tree (Music › Piano › Technique). Renaming, recoloring and moving a topic edit only this list. The worker refuses a cycle. Deleting a topic with children asks whether they move up a level or go too; assignments of a deleted topic are ignored when read.
- **Assignment** is an optional `topics: string[]` prop that every block type accepts, declared once in the registry rather than per type, and stored only on blocks that carry topics. Being a prop, it follows undo, copy, duplicate, split, history and export with no extra code. In the editor it is a string prop added to every block spec. A page's topics are set from its header or page menu (a page operation, like its icon). The worker refuses an ID the Journal does not define. Topics are not links: `block_links` is not involved. As built (P14.6): `defineRegistry` wraps every type's props schema and editor codec (`topics: false` on the workspace root and the Journal, whose own `topics` prop is the tree); the editor prop holds the IDs joined by spaces, and a split line starts untagged (BlockNote gives the new block default props). Only a page operation (`pages.update` with `topics`) refuses an ID the tree does not define; an editor batch drops such IDs instead (a block pasted from another workspace, or tagged with a topic deleted since), since a refusal would make every save of the page fail. Tagging a page is recorded in the history and does not move "edited".
- **Inheritance**: a block's topics cover the blocks inside it; a page's cover its content and its sub-pages. In the other direction, viewing a topic includes its sub-topics by default ("this level only" narrows it).
- **`block_topics (block_id, topic_id)`**: which blocks carry which topic, written in the same transaction as the props, as `block_links` is, and rebuildable from them. Only tagged blocks have rows. It spares every topic query a scan of all props. As built (P14.6): kept by triggers on `blocks` (insert, update of `props` or `type`, delete; migration `0008_block_topics`), so every write path (editor batches, page operations, duplicates, imports, restores, purges) keeps it with no code of its own; the triggers' `WHEN` clauses make an untagged write cost one JSON lookup. A deleted block keeps its rows until it is purged; readers check liveness. `rebuildBlockTopics` rewrites it from the props, and `checkWorkspace` reports any row out of step (`topics`).
- **Picker**: searchable like the code block's language picker, across every level with the path shown ("Music › Piano"), several topics ticked at once, and "Create topic …" for a new name. Opened by Ctrl+Shift+D (on the caret's block, on every selected block in block selection, on the page when the focus is in the title), by "Topics…" in the block handle menu and the page menu, and from the chips under a page's title. A tagged block shows its topics as chips at the end of its line, drawn by a `<style>` rule keyed by `data-id`, never in BlockNote's DOM. As built (P14.6): BlockNote shows the prop as `data-topics` on the block's content, so the rules select `[data-topics~="<topic id>"]` and need no walk of the document (`editor/topic-chips.ts`); a pseudo-element after the block's text holds one box, so a block's topics share one chip, their names in the tree's order, coloured as the first; every block's content resets the rules' variables, so blocks inside a tagged callout or toggle show nothing of it; table cells and blocks without text (media) show no chip. A press on the chip opens the picker for that block (its box is measured from the end of the text); since P14.7 it opens a menu of the block's topics' views with Edit topics… below them. Space ticks while the search is empty; → on a topic chooses where "Create topic" puts a new one. The tree is managed from Topics in the Journal's bar: rename in place, the eight tag colours, sub-topics, drag (mouse events) to reorder or nest, and a delete that asks about sub-topics; uses are counted with sub-topics, live blocks and pages only (`topics.list`). Tree operations (`topics.create`, `.update`, `.move`, `.delete`) are one transaction each on the Journal's props, outside the history and without moving its "edited".
- **Topic view**: one topic (with its sub-topics), a date range, and which sources to show. It is built in five steps:
  1. The topic and its sub-topics, from the tree in code (set T).
  2. The blocks and pages carrying a topic in T, from `block_topics`.
  3. Each tagged block with its subtree, dated by its ancestors: inside a `journalDay`, that day; at week level, the week (shown before the days); in an ordinary page, the day it was created (from the history), labelled with the page. A block inside another tagged block shows once, at the outer one.
  4. Each tagged page with its sub-pages (set P), shown through its activity: `block_history` grouped by `page_id`, `day` and `kind` for P, one row per page and day ("+3 added · 1 changed"), opening the side peek as Edited pages does.
  5. Merged, filtered by each item's own date, grouped by week (whole weeks, by their Thursday).
- An optional source, on by default and switchable off: untagged blocks that mention a page in P (from `block_links`), so links dragged into the Journal count towards the page's topics without tagging them again.
- As built (P14.7): `topics.view` (`packages/store/src/topic-view.ts`) reads the ancestors of every tagged block and mention with one recursive query per 500 IDs, the sub-pages of the tagged pages with one recursive query down, the activity with one grouped query over `block_history (page_id, day)`, and the creation days of blocks in pages from their `created` history rows (else `created_at`). A tagged block inside another block tagged with a topic of the set shows once, at the outer one; at "this level only" a block tagged with the topic inside a block tagged with a sub-topic is its own item. Mentions inside the pages of P are left out (they are those pages' activity), and activity has no approximation for days before the history began. Every item is filtered by its own date; counts per source cover the range whatever sources are shown; weeks are read six at a time (`before`: the last week's Monday) and the view asks for the next ones when its end comes within a screen. The view is a Journal tab (breadcrumb Journal / Topics / topic), with the tree on the left (counts with sub-topics) and Manage topics in its bar; Topics in the Journal's bar opens the first topic (or Manage topics when there is none). A press on a block's chip opens a menu of its topics' views and Edit topics… (the picker); a topic under a page's title opens its view. A Journal block's date opens its week; a block in a page opens there; an activity row opens the page in the side peek with that day's changes, as Edited pages does. Measured on the Journal fixture in P14.9.

**Performance risks.** The data side is light: saves run in the data worker, never in the window being typed in, and every Journal query goes through an index. The points below are measured on the Journal fixture (12.2) when they are built; where a budget is missed, the optimization listed is applied.

| Risk | How it is checked | Optimizations if needed |
|---|---|---|
| Several week editors in the Journal view: memory, opening time, a jank when a week turns into an editor while scrolling. The largest risk. | P14.1 spike; `pnpm bench:e2e`: first paint, scrolling across 20 weeks, memory with N live editors. Measured: 20 live editors opened in 609 ms and cost about 4 MB each; editors built near the screen and released far from it open in 120–180 ms with two or three live, and building one while scrolling costs a frame or two (95th percentile 24–29 ms, slowest about 40 ms, no long task) | Applied: live editors within one screen, released beyond three; since 2026-12-16 the view shows one week at a time, so one week is live |
| Drawing a large topic result (thousands of items over years) | `pnpm bench:e2e`: topic view first page on the fixture | Load by weeks and add more on scroll (built from the start); static drawing; a cap per week with "Show all" |
| A tagged page with a large subtree (hundreds of sub-pages) makes set P large | `pnpm bench`: topic query with the fixture's 300-sub-page tagged page | Cache P per topic in the worker, cleared by tree changes; or write inherited page topics into `block_topics` |
| Large operations write many history rows (duplicating or pasting 2,000 blocks) | `pnpm bench`: duplicate a 2,000-block page with history on, compared with off | Prepared statements and multi-row writes; the batch stays one transaction |
| Dating results and inherited topics by walking ancestors | `pnpm bench`: topic query | One recursive query per request, never one per item; cache a block's day within a request |
| History and `block_topics` writes slow every save | `pnpm bench`: apply a batch with one changed block stays within its budget; `pnpm bench:e2e` typing on a week | Skip the history write when the block already has a row today and only `kind` would stay the same |
| Database growth (history size), backups getting slower | Size of the fixture's history; backup time before and after | Retention: merge rows older than N months into one per block per week |
| Rebuilding or checking `block_topics` on a large workspace (upgrade, `checkWorkspace`) | Integration test timing on the fixture | Rebuild in pieces at open; check only in tests and repair |

**Converting a Notion journal.** A command over blocks already in the workspace, so it can run any time after import. Dates are inferred from the year page, month toggle, week title and row label; each row of a week table becomes a `journalDay`, each line starting with "- " a block in it; toggles and other blocks beside a week's table become week-level blocks. A week cut in two by a month boundary (two tables in two month toggles) merges into one week, the earlier half first. Rows whose date is uncertain, and toggles whose heading looks like a date (which may belong in that day), are listed for review. Nothing is written until the user accepts; the conversion is one transaction, checks that the text before and after is the same, and leaves the source pages as they were. As built (P14.8): the page menu's **Convert into Journal…** on the page that holds the year pages and month toggles. The plan is pure (`planJournalConversion` in `packages/model/src/journal/convert.ts`); the store previews it (`journal.convertPreview`) and writes it (`journal.convert`, `packages/store/src/journal-convert.ts`). Structure is trusted before labels: a year page (`2025`), month toggles (`Tháng N`, `Month N`; outside a year page they belong to the year after the last year page, or this year), a database or pages of week pages (`Tuần N - title`; the title after the dash becomes the week's own title), and in each a two-column table whose rows are consecutive days. A table's first day is the one most labels agree on, counting each row's place; a label within three days of its place is read as written, a farther one (`1/6` in a July week, `8/11` in January, `17//1`) and a row with writing but no label are placed by their place and reported. Bare day numbers take the month of the row above, rolling over at a month's end. A cell is cut at its line breaks only: each line starting with "- " starts a paragraph (the dash kept), other lines join the paragraph above, and the label's text after the date (a mood) goes first in the day in italics; the pieces must join back to the cell. A week page without a dated table goes to the week guessed from the dated week pages around it in its month (reported, with a week the user can change). A week page whose written rows are all found, row for row, in another page's table is a Notion copy: its days are taken once, its other blocks are compared with the original week's and only those found nowhere else are kept (reported, with a week to change); mentions are compared by what they point to, since a copied page's mentions point to its own copies of the same headings. A day written the same in two places is taken once; written differently, both are kept in source order. A heading, toggle heading or toggle beside a table that names a day (`Suy ngẫm 16/10`) stays with the week's own blocks unless the user moves it into that day. Blocks that are not a year, a month or a week stay where they are and are listed. The preview carries a hash of the source rows; the write refuses a changed source and a page converted before (a `meta` row per source page), writes weeks in date order (a week already in the Journal keeps its blocks: the week's new blocks go after its own, each day's before what the day holds), copies blocks with new IDs and their creation times, points mentions of copied blocks (and of copies left out) to the Journal's copies, records no edit history (as imports), then reads every written block back and counts the characters written against the plan before the transaction ends. On a copy of the real journal (101 week pages): 96 weeks, 558 days, 3,902 blocks in about 7 s; every line of the source found in the Journal by an independent check.

**Export back to Notion** (not planned; checked feasible): a ZIP Notion can import (Markdown or HTML, CSV for databases, the files). The old layout can be rebuilt, but a table cell holds text only, so days holding toggles, images or nested lists are flattened; one page per week with a heading per day loses less. Topics become text or page properties; history and day frames are lost.

**Reusable pieces** that section 14.5 could later expose to users: a typed date field on a block, a "label column + children" frame, a topic tree assigned to any block, date-grouped views, and a set-up-from-template action (the week).

**Schema impact.** New block types and props; two tables: `block_history` (14.1), needed by Edited pages and topic activity, and `block_topics` (derived, rebuildable); optionally a partial index on `json_extract(props, '$.date')` for `journalDay` (the query must repeat its `WHERE` term).

### 14.4 AI access (research before the design is final)

Goal: an AI agent answers questions about the notes in few steps, for example "when did I look into X?", "summarize my piano practice from date A to date B", "read today's entry and comment on it".

**One read layer, several clients.** The read API in `packages/store` (4.2) is shared by every client:

| Tool | Returns |
|---|---|
| `search(query, { from, to, topics, under })` | Ranked snippets with date, page path and block ID |
| `timeline(query, from, to)` | Only the matching entries in a date range, oldest first |
| `day(date)`, `week(date)` | Journal entries for a day or week |
| `read(id, { depth })` | A page or block as Markdown (registry `markdown()`), with block IDs as anchors |
| `outline(under)` | The page tree, titles only |

Output is compact Markdown with citations (date, page path, `mynote://` link); results are capped and paged so one call never floods the context.

Clients:
1. **`mynote-mcp`**: an MCP server over stdio, started by an AI client such as a desktop or command-line agent. It opens the database read-only (4.1), so it works while the app is closed. Writing (for example "add this to today") comes later, always confirmed.
2. **In-app chat**: the same tools, plus the current page and selection as context; citations open the cited block.
3. **Direct SQL**: a fallback for power users; the schema is documented (section 6).

**Search comes first.** Answer quality depends mostly on retrieval. The first version uses keyword search (FTS5 with the Vietnamese rules, section 6.9) plus date, topic and page filters; the agent retries with other keywords. Semantic search (embeddings) is added only if real use shows answers missing because the notes use different words: a rebuildable `block_embeddings` table, a local model, brute-force similarity; no vector database.

**What MyNote builds and what it does not.** MyNote builds retrieval, the tools, context assembly (what to send, within a token budget) and the chat UI. The orchestration loop is small. The language model is external.

**Privacy.**
- `aiExcluded` subtrees are never returned by any tool and never indexed.
- The in-app chat can use a cloud model (better answers; note content leaves the machine) or a local model (private; weaker, especially in Vietnamese). With a cloud model, the app shows what will be sent and asks per conversation.

To research: tool shapes and token budgets on real data; Vietnamese keyword recall; whether embeddings are needed and which model; MCP specification version and client support.

### 14.5 User-defined blocks without changing the source (research before the design is final)

Goal: a user, or an AI working from the user's description, creates a new block type while the app runs, without editing MyNote's source.

**Prior art.** Notion's custom blocks (private alpha in 2026) run user-authored interfaces in sandboxed iframes, declared on a Worker, with the viewer's permissions. Notion also renders uploaded HTML in a sandboxed iframe. Its public API cannot create new block types.

**What a block type consists of today** (section 7): the model half (name, schemas, containment, text, Markdown and link extraction, codec) and the editor half (rendering, where children go, keyboard behavior, clipboard, menus), plus the views and actions around it. Which parts can come from users decides what they can build:

| Level | What the user provides | Safety | Can build |
|---|---|---|---|
| 1. Declarative definition | Data: name, icon, typed fields, containment, layout presets, a topic tree, templates, a Markdown template, date-grouped views | Safe: the app interprets data | Journal-like structures (practice log, reading log), if the reusable pieces of 14.3 exist |
| 2. Sandboxed widget | HTML, JS and CSS in an iframe with no network and a narrow message API (read and write its own props; read only the queries the user granted) | Safe within the sandbox | Charts, trackers, timers, small tools |
| 3. Trusted plugin | Code running inside the editor | Full trust, like source code | Anything, including keyboard behavior. Not planned |

**Limits of levels 1 and 2.** They cannot change how typing, selection, Enter or Backspace behave; that needs code inside the editor (level 3 or source). A widget is an island: its content has no inline editing, no shared undo and no per-item IDs, and search sees only the text it declares. Level 1 can only compose what the app already provides.

**Storage.** A definition is a block of type `blockDefinition` (`props`: name, icon, version, field schema, declaration or code, requested permissions). Each use is a block of type `custom` (`props`: `definitionId`, data). The app ships one generic `custom` type that interprets definitions. No schema change.

To research: iframe sandboxing in Electron (sandbox attribute, CSP, a dedicated protocol), the message API, the permission prompt, what happens to existing blocks when a definition changes, and how AI-generated code is shown to the user before it runs.

### 14.6 English study and translation (Next tier)

A place to study English by topic, where phrases met while reading are collected with the sentence they came from, noted freely, and gathered in one list to review. It replaces a folder of Markdown files (topic folders, one file per cluster, tables of *Expression | Vietnamese | Example*), where the phrases are scattered over every file and none of them can be found, noted or reviewed in one place. Translation of selected text, on request, serves it and works everywhere else in the app too.

**Structure.** One study area per workspace, beside the Journal. Unlike the Journal, everything inside it is ordinary pages and databases; what sets it apart is collecting.

```
study (one per workspace, fixed sidebar entry "English")
 ├─ database "Topics"                 rows are topic pages (an ordinary database)
 │    └─ record "Sports and exercise"
 │         └─ page "Cluster 1 – My exercise habits"   ordinary sub-pages, laid out by hand
 └─ vocabulary (one, under study; not in the page tree)
      └─ term "out of sight, out of mind"
           props: { phrase, key, meaning?, status?, contexts: [{ sentence, start, end, blockId, pageId, at }] }
           children: the term's free note (any blocks)
```

- **`study` block**: created on request (the sidebar's English entry offers "Set up English study" while there is none), never more than one, under the workspace root. It is shown and edited like a page (title "English", renameable; an editor rooted at it, so notes can sit around the database), but it is not a page: it cannot be moved, duplicated, trashed or turned into anything, and the sidebar shows it as a fixed entry beside the Journal with its sub-pages expandable below it. It is set up in one worker transaction with a `Topics` database (title property, plus a Status select the person may change or delete) and the `vocabulary` block. As built (P15.4): the type is `isPage` (title, icon, layout, breadcrumbs and renaming come from pages) but not placement only, so nothing duplicates it; move and trash refuse it by type; it has no editor codec, since it is never a block inside an editor. The setup is a dialog opened from the English entry (`study.setUp`), not a page: a view names a block, and there is none before the setup. The sidebar lists under English the study's pages and, in place of each database on it, that database's records (`study.get`); those rows are renamed, opened and trashed there but not reordered or moved, since a record's parent is the database.
- **A page is in the study area** when the `study` block is among its ancestors. `blocks.resolve` answers `inStudy` for the page, so the editor and the page header know without another query. Collecting and the term chips exist only there; translation exists everywhere.
- **`vocabulary` block**: the container of terms, one, directly under `study`, never shown in the page tree, never moved or deleted. Only `term` blocks go in it (containment `terms`). It is `hiddenFromEditors`: `loadTree` leaves it and everything under it out, so the study page's editor never sees or writes it.
- **`term` block**: one phrase. It is page-like (it has a body and opens in the side peek) but not a page: it is not in the sidebar, the page picker or Edited pages, and it cannot be placed anywhere but the vocabulary. `text` is the phrase as first collected (the title, kept in the `phrase` prop), `search_text` adds the meaning after it (the registry's `searchTerms`, search text version 4) so search finds a term by either, and a snippet shows the phrase. Editor batches never write, place or delete a term: only the term operations do. Props:
  - `key`: the phrase in NFC, lower case, inner spaces collapsed, outer punctuation and spaces trimmed. Unique among the vocabulary's live terms (checked by the store, with a partial unique index `blocks_term_keys` on a live term's key as the last guard and the lookup by key); the props schema refuses a key that is not `termKey(phrase)`; collecting a phrase whose key exists adds a context to that term instead of making a second one.
  - `meaning?`: one short line (the Vietnamese meaning). Content: moves `updated_at`.
  - `status`: `new` (default, not stored), `learning`, `known`.
  - `contexts`: where the phrase was met, oldest first: the sentence as it was then (a snapshot, so later edits to the page never change it), the phrase's offsets in it, the block and page it came from, and when. Collecting the same phrase in the same block again adds nothing.
  - Children: the term's note, any ordinary blocks, written only when typed. A term with no note is one row.
- **`term_sources (term_id, page_id, block_id)`**: derived from `contexts`, kept by triggers on `blocks` as `block_topics` is (insert, update of `props`, delete), rebuildable (`rebuildTermSources`) and covered by `checkWorkspace`. Indexed by `page_id`, so a page's chips are one indexed read.
- Containment is checked by the store: one `study`, one `vocabulary` in it, terms only in the vocabulary, no page, database or Journal block inside a term (at any depth, as the Journal's rule: `pageFreeArea` in `tree.ts` covers both). A term's body is edited by an editor rooted at the term, as a week is.

**Collecting.** Ctrl+Shift+C, or **Collect** in the right-click menu on text, with text selected in a page in the study area:

1. The selection must lie inside one block's text (a paragraph, a list item, a table cell…) and be at most 200 characters; otherwise a notice says why and nothing happens. Block selection, code and equations are not collected.
2. The renderer cuts the sentence around it from the block's text (`sentenceAround` in `packages/model`, pure and unit-tested: sentences end at `.`, `!`, `?`, `…` and line breaks; decimal numbers, abbreviations such as "e.g." and closing quotes stay inside), and sends phrase, sentence, offsets, block and page to the worker (`terms.collect`), which finds the term by key or creates it, adds the context and answers the term in one transaction. The page's text is not changed: nothing is marked in the editor.
3. A small card opens under the selection with the phrase and a **Meaning** box holding the caret: Enter saves the meaning (`terms.update`), Escape or a click elsewhere leaves it empty; either way the term exists and the caret goes back where it was. With translation on (below), the box is filled with the translation, selected and faded until it is accepted with Enter or typed over; the request runs while the card opens and never delays it. A term that already has a meaning shows it instead of a box, with "+1 context".
4. The term's chip appears at once in the page's chip row (the row reads `terms.forPage` again on every workspace revision).

As built (P15.5):

- **Reading the selection** (`editor/collect-selection.ts`, from the editor's ProseMirror state): both ends in one text block (a table cell counts, under the table's block ID; the nearest `blockContainer` names the block). Its text reads hard breaks as line breaks and mentions by their leaf text, so offsets and sentence agree. Spaces selected around the words are left out. Refused with a notice: an empty selection, two blocks, code and equations, punctuation alone, a phrase across lines, more than 200 characters, and block selection (Ctrl+Shift+C passes through it, so the shell's handler gives the notice). Before the worker is asked, the editor saves the block, since the store checks it.
- **`sentenceAround`** (`packages/model/src/study.ts`): a terminator ends a sentence only before a space, a line break or the end ("3.5", "e.g.," and "example.com" go on). A full stop or ellipsis followed by a lower-case letter or a digit goes on ("e.g. the", "well… maybe", "Jan. 5"). Titles and introducing abbreviations (Mr., Dr., e.g., i.e., cf., No., month names) and single-capital initials never end one. Repeated marks and closing quotes and brackets stay with their sentence. Marks the phrase ends with may end it; marks inside the phrase do not. A sentence over 2,000 characters is cut to a window around the phrase at word boundaries.
- **`terms.collect`** (`collectTerm` in `packages/store/src/study.ts`): the page must be live, a page, and below the study (the study page itself is not "in the study area", as `inStudy` answers). The block's nearest page must be that page (a sub-page's block is refused). Phrase and sentence are stored in NFC, and the offsets must name the phrase. A new term goes at the end of the vocabulary and records a `created` history row. A place added to an existing term writes no history row and leaves `updated_at` alone, since contexts are not content. The same block again changes nothing. **`terms.update`** (`updateTermMeaning`): spaces collapsed, empty clears; it moves `updated_at` and records a change.
- **The card** (`shell/collect/CollectCard.tsx`, state in `services/collect.ts`) follows design states 4 and 4b: "Collected · <page title>" or "Already collected · +1 place (N in all)" ("already from this line" when nothing was added), the phrase, the Meaning box or the known meaning, the sentence with the phrase in bold, and the keys. Enter and Escape put the selection back (the phrase stays selected in the editor); a click elsewhere just closes it. A card with a known meaning focuses a hidden Close button, so Enter closes it rather than splitting the line under it; design 4b's "Enter opens the term" waits for the term view (P15.6). The translation is asked for in parallel with `terms.collect`, the phrase only, and fills an empty, untouched box, selected; while translation is off, the main process sends nothing.
- **Menus.** Collect follows Translate in the right-click menu when the focused editor's page is known to be in the study area. Each editor looks its page up when it opens (`blocks.resolve`), and the open editors' pages are looked up again on every workspace revision. The translation card offers **Collect** there too: this section asks for it, though design state 9 said that card adds nothing on such pages. The card reads the selection when it opens, since its button takes the focus. It collects with the translation as the meaning of a term that has none.

Collecting is not part of the editor's undo history (it changes no block of the page). The chip's menu undoes it: **Remove from this page** takes this page's contexts off the term (the term is deleted with them when it has no other context, no meaning and no note), **Delete term** deletes it with an **Undo** notice.

**The chip row.** Under the page's title, beside the topic chips and drawn the same way (outside BlockNote, so it is never editable or selectable as text): one chip per term with a context on this page, in the order collected. A topic or cluster page shows only its own terms, never its sub-pages'. A chip without a meaning is faded. The row wraps; with more than about two lines it folds behind "+N more".

- **Hover** (after 300 ms, as the mention card) shows a card: the phrase, the meaning, the sentence with the phrase in bold, "and N more places" when there are other contexts, and the status. Moving into the card keeps it open; nothing in it is loaded from elsewhere.
- **Click** opens the term in the side peek (Ctrl+click: a new tab; the middle button: a tab behind), like a database record.
- Right-click: Open, Remove from this page, Delete term, Status ▸.

**The term view** (side peek or tab; `View.peek` names the term as it names a page): a header with the phrase (renaming it changes its key; a key that another term has is refused with a notice), the meaning box, the status, and the contexts, each its sentence with the phrase in bold and **↗**, which opens the page there and reveals the block (§9.1); a context whose block is gone says so and keeps its sentence. Below, an editor rooted at the term for the free note (meanings, paraphrases, collocations, examples of one's own). The peek writes nothing until something is typed.

As built (P15.6):

- **Store** (`packages/store/src/study.ts`): `termsForPage` (live terms through `term_sources`, ordered by when each was first collected on this page, with the first sentence here, the places here and in all, and the titles of the other live pages), `loadTerm` (places with their page while it is live and whether the block still is; the topic is the record of a database whose parent is the study, at or above the first place's page), `updateTerm` (replaces P15.5's `updateTermMeaning`: meaning, phrase and status; the phrase is NFC with spaces collapsed, its key checked against the other live terms; the meaning and the phrase move `updated_at` and record a change, the status does neither), `removeTermFromPage`, `deleteTerm` and `restoreTerm` (soft delete with `deleted_at`, contexts kept, so Undo brings the term back as it was; refused when another live term has taken its key). A deleted term is not in the trash list, which lists pages. `locateBlock` treats a term as its own page, so a search hit on a term or its note opens the term view. Bridge: `terms.update` (now `{ id, meaning?, phrase?, status? }`), `terms.forPage`, `terms.get`, `terms.removeFromPage`, `terms.delete`, `terms.restore`.
- **The chip row** (`page/terms/TermChips.tsx`, under the page topics in the page header) is drawn only on a live page with `inStudy` that is not a term, and only once the page has a term (an empty box on every study page would teach nothing the right-click menu does not). The head says "Collected · N" and, in the main view, the key. It folds when the chips take more than two lines: a hidden copy of the row with every chip and the "+N more" button is measured (`page/terms/chip-fold.ts`, unit-tested), and chips are dropped until the button fits on the second line; "+N more" opens the rest and "Show less" folds again. The hover card is a `Popover` (300 ms; moving to another chip while one is open shows it at once; leaving waits 200 ms so the pointer can reach the card). A click opens the term in the side peek, Ctrl+click a tab behind (Ctrl+Shift+click in front), the middle button a tab behind. The right-click menu is `MenuPopup` with Status as a submenu; Remove from this page and Delete term show an Undo notice when the term goes.
- **The term view** (`page/terms/TermView.tsx`) is drawn by `PageView` when the loaded root is a term (`loadTree` answers its type), so scrolling, the gone view and the peek's closing work as for pages; Restore in the gone view calls `terms.restore`. The phrase and the meaning are saved on Enter or when they lose the focus, and Escape takes the draft back; a refused rename shows the store's notice and the old phrase. Go to opens the page in the main view (`nav.openBlock`, which reveals the block). The note is a `PageEditor` rooted at the term with `noPages` (as in the Journal: no Page or Database in its menus, pages pasted or dropped become mentions); the change tracker records only edits, so opening a term writes nothing. The peek and the view bar show no page menu for a term. Collecting is not offered inside a term's note.
- **The collect card** for a term that has a meaning now opens the term on Enter (design state 4b).

**The vocabulary view.** A view of its own in a tab (`View.study = { kind: 'vocabulary', … }`), reached from the English entry in the sidebar and from the study page's header. A table of every term: phrase, meaning (edited in place), status, topic (the Topics record above the first context's page, computed when read), places (number of contexts) and collected date; a search box (phrase and meaning, with the search rules of §6.9), filters by topic, status and "no meaning", sorting by phrase, date or topic. A row opens the term in the side peek. Built on the database view's table component where it fits, but it is not a database: terms carry contexts and a key, which no property type holds. Review (flashcards with spaced repetition, from the meaning and contexts) is a later step and needs only new props on the term.

As built (P15.7):

- **The view** names the study block, as a Journal mode names the Journal: `View.study = { kind: 'vocabulary', search?, topic?, status?, noMeaning?, sort? }` with `main` the study's ID (`topic` is a Topics record's ID or `'none'`; `sort` is `newest` by default, `oldest`, `phrase` or `topic`), checked by `tabSessionSchema` and saved with the tab. Opening it is a step in the tab's history (`nav.openVocabulary`); the search, a filter or the sort changes the view in place and keeps the term open in the side peek. The search box changes the view 250 ms after the last key. Opening the study page from the view (the "English" crumb) is another step: `navigate` and `openPage` no longer treat a view of the same block as "already shown" when it is the vocabulary.
- **Store** (`listTerms` in `packages/store/src/study.ts`, bridge `terms.list`): every live term in the vocabulary, newest first, with its phrase, meaning, status, places, collected date and topic (the Topics record above the first place's page, read once per page). `study.get` also answers how many live terms there are, for the sidebar. The search, filters and sort are the renderer's (`page/study/vocabulary-filter.ts`, unit-tested): a vocabulary holds hundreds of terms, not the 100,000 blocks full-text search is built for. The search uses §6.9's rules on the phrase and the meaning (`parseSearchQuery`, `matchSearch`): every word typed starts a word, case is free, marks not typed are free. "No meaning" counts the terms without a meaning that the search and the other filters keep. Sorting by topic orders by the record's title, newest first inside one, terms without a topic last.
- **The table** (`page/study/VocabularyView.tsx`) is a plain table, not the database view's grid: its cells are the term's own fields, and only the meaning is edited. A click on the meaning types in place: Enter saves and moves to the next row's meaning (with "No meaning" on, the saved row leaves the list), a click elsewhere saves, Escape takes the draft back; with translation on, Ctrl+Shift+X in an empty box fills it with the phrase's translation, selected (the box carries `data-translates-itself`, so the shell's Ctrl+Shift+X leaves it alone; while translation is off, Settings › Translation opens). Anywhere else on a row, a click opens the term in the side peek (Ctrl+click or the middle button: a tab behind, Ctrl+Shift+click: in front; Enter on a focused row: the peek), and the peeked row is shaded. Changes made in the term view show in the list on the next workspace revision.
- **Reached from** the sidebar's Vocabulary row under English's pages, with the number of terms (shown while English is expanded), and from Vocabulary in the English page's bar. The view's bar reads "English / Vocabulary" (the first crumb opens the study page) and has no page menu or backlinks; the tab is titled Vocabulary with the collect icon.

**Translation.** Translating selected text on request, anywhere: note pages and the side peek, the Journal and its read-only views, the term view, and web tabs.

- **Asking.** Ctrl+Shift+X, or **Translate** in the right-click menu on text (note pages, the Journal, web tabs), with text selected, at most 5,000 characters. Off by default: until it is turned on in Settings › Translation, Ctrl+Shift+X opens that section with a line on what is sent and where.
- **Where it shows.** On MyNote's own pages, a card under the selection (above it when less than 180 px is left below): the languages (the detected one → the target), the translation, Copy, and **Collect** when the page is in the study area (collecting with the translation as the meaning; P15.5). A failure shows its reason with **Try again**. It closes on Escape, a click outside or a scroll. The renderer reads the selection itself (`services/translation.ts`: a text box's or field's selected value and its rectangle, else the page's selection), so it works in note pages, the side peek, the Journal, its read-only views and dialogs alike; the card is `shell/translate/TranslationCard.tsx`, drawn once in the shell. In a web tab the page is a native view drawn over MyNote's renderer (§10), so a card in the renderer cannot cover it: the card is a `WebContentsView` of MyNote's own, added to the window after the page's view (so above it) and placed at the selection's rectangle (P15.1 spike, PLAN P15 Evidence).
  - It is created on first use and kept hidden between uses: creating and loading one takes about 100 ms, while moving and filling a kept one is immediate.
  - Its background is transparent outside the card. The view catches every press inside its bounds, so the bounds hug the card with just enough room for its shadow (a clipped shadow shows an edge), and the card reports its height so the view follows it.
  - It has its own in-memory session that refuses every request, a page shipped with the app (a data URL built by `src/main/translation-card-page.ts`, with a CSP that allows nothing but its own style and script), and a preload (`src/preload/card.ts`, `out/preload/card.cjs`) that receives what to show and sends Copy, Close and the card's height, on one channel whose sender the main process checks. Copy writes the translation the main process holds, never text from the card; Copy and Close give the focus back to the page. `src/main/translation-card.ts` (`WebTranslationCard`, `placeCard`). The translation is remote data, so it is set with `textContent` only. The card follows MyNote's theme and zoom.
  - It never takes the focus: the page keeps the keyboard. A page's selection survives another view taking the focus, but the page then stops receiving keys.
  - It sits below the selection, or above it when there is no room below, and inside the page's view sideways; a view cannot reach outside the window.
  - It closes on a key or a mouse press in the page (`before-input-event`, `before-mouse-event`), on navigation, when the tab is hidden or covered (`ui/covered.ts`) and when the window is resized. Whether wheel scrolling reaches `before-mouse-event` is checked when built.
  - A frameless child window was tried and set aside: it stays where it was when the main window moves, and it is a second top-level window to keep in step.
- **Reading a web page's selection.** From the page's main frame in an isolated world (`executeJavaScriptInIsolatedWorld`), never the page's own world: a page that replaces `getSelection` or `Selection.prototype` fools its own world but not the isolated one (checked). It gives the selected text and its rectangle in CSS pixels, which the main process multiplies by the page's zoom and offsets by the view's bounds; in a text field, the field's selected value and the field's rectangle. A selection inside a frame (an iframe) cannot be seen from the main frame, and Electron runs scripts in a sub-frame's main world only. The right-click menu gets it anyway: Electron's `context-menu` params carry `selectionText` and `selectionRect` for any frame, in the view's coordinates. Ctrl+Shift+X with the focus in a sub-frame (`webContents.focusedFrame` is not the main frame) shows the card with "Right-click the selection to translate text inside a frame". Web pages have a native right-click menu (`menu.popup`, P15.3): Cut, Copy, Paste and Select all on editable text, Copy on selected text, and Translate whenever text is selected; a page that draws its own menu cancels the event, so none appears. Links and images get nothing yet. While translation is off, Ctrl+Shift+X or Translate in a web page sends `translationOff` on `mynote:web-tab` and the renderer opens Settings › Translation.
- **Provider.** The main process translates (`src/main/translate.ts`); the renderer never reaches the network (§4.1). A provider is `{ id, translate(text, { from, to }) }`, so another can replace the first without touching the UI. The first is Google Translate's public web endpoint, the one browser extensions commonly use: `https://translate.googleapis.com/translate_a/single?client=gtx&sl=<from>&tl=<to>&dt=t&q=<text>`, text cut at line, sentence or word boundaries into pieces of at most 1,200 characters, pieces translated in order and joined with their own spacing, the detected language taken from the answer. `dt=bd` (dictionary entries by part of speech) is not asked for: checked on 2026-12-19, it lists a word's senses in an order that puts rare ones first (for "run", "đâm xuyên qua", "kinh doanh" and "bay màu" before "chạy"), which would mislead more than help; an AI provider is the better way to explain a word. **This endpoint is undocumented and unsupported**: Google may limit, change or close it at any time. A failure shows "Translation is unavailable: <reason>" in the card and never blocks collecting; replacing it with Google Cloud Translation (an API key) or an AI model (§14.4, which can use the context sentence) is a provider change. Chrome's on-device Translator API is not an option: Electron 45 (Chromium 156) does not expose it (`typeof Translator` is `undefined`, checked 2026-12-19), since the API and its models are part of Google Chrome, not Chromium.
- **Rules.** Only the selected text is sent (with collecting: the phrase; never the sentence or the page), only on the person's request, never while typing or on hover. No cookies, no referrer, a 10 s deadline, https only, to the provider's fixed host. The last 100 answers are kept in memory while the app runs. Settings › Translation (per device, `translation` in `settings.json`): on or off, the target language (Vietnamese by default) and the source (detect by default). Turning it on in a workspace with the password lock (§4.3) says that the selected text leaves the computer.
- **Bridge.** `translation.get` and `translation.set` (the setting, answered by the main process) and `translation.translate` (`{ text }`, at most 5,000 characters, checked in the main process). Failures carry a code: `translation-off` while the setting is off (nothing is sent), `translation-limited` when Google answers 429, `translation-timeout`, and `translation-failed` for anything else (another status, an answer that is not the expected JSON, an empty translation, a redirect, which is refused so the request stays on the fixed host). Failures are not cached. The request is Node's `fetch` with no cookie jar and no referrer.
- **Tests.** In test builds the provider's requests go to `MYNOTE_E2E_FAKE_WEB` like link previews, and hidden test windows without it refuse every translation, so they never reach the web.

**Keys.** Ctrl+Shift+C (collect) and Ctrl+Shift+X (translate): side by side under the left hand, and free today. Taken nearby: Ctrl+Shift+D (topics), Ctrl+Shift+E (inline equation), Ctrl+Shift+S (strikethrough, BlockNote), Ctrl+Shift+T (reopen tab), Ctrl+Shift+V (paste as plain text), Ctrl+Shift+Z (redo), Ctrl+Shift+6–9 (lists, BlockNote) and Ctrl+Shift+I (developer tools in development). Alt was set aside as awkward to press. Checked again in the P15.1 spike: no binding in MyNote's renderer or main process, BlockNote, Tiptap or ProseMirror; Chromium's editing does nothing with either in an editable element (no `cut` or `copy` event, the text unchanged). They are matched on `code` (`KeyC`, `KeyX`), as Ctrl+Shift+D is, so the keyboard layout or a Vietnamese input method does not change them. Block selection lets Ctrl+C, X and V through to clipboard events whatever Shift says; collecting and translating act on a text selection only, and that case checks `!shiftKey` when they are built. In web tabs the main process takes Ctrl+Shift+X before the page, as it does the tab keys (§9.2), so a site's own Ctrl+Shift+X does not reach it (the page sees no keydown, checked). Ctrl+Shift+C is left to the page: collecting does not exist in web tabs.

**Turning tables into terms** (optional, last). A table whose header names columns like Expression / Vietnamese / Example (the imported Markdown files' *Core Language* tables) can be turned into terms from its menu: each row a term with the meaning from the second column and the example as a context whose block is the table. A review lists phrases that already exist; nothing is written before it is accepted; one transaction.

**Schema impact.** New block types `study`, `vocabulary` and `term`; a derived table `term_sources` (migration with triggers); `search_text` of a term includes its meaning (a `search_text_version` step); archives, backups and restores carry them like any block; `checkWorkspace` checks containment, unique keys and `term_sources`.

---

## 15. Open questions

1. ~~Simple tables: whole grid in one block, or rows as child blocks?~~ Decided 2026-12-07 (P4): the whole grid stays in the table block's `content`, matching BlockNote's single table block. Row, column and cell IDs survive edits by content matching (§7.2). Revisit only if links to single rows are needed.
2. ~~Toggle open/closed state: per block or per device?~~ Decided 2026-12-07: per block, as the `open` UI-state prop (6.3, 6.8). It travels with backups and exports, and saving it never bumps `updated_at`.
3. Purge window for soft-deleted ordinary blocks (30 days proposed).
4. ~~Exact Drizzle / drizzle-kit versions and migrator behavior at app start (5.2).~~ Settled by the P1.6 spike on 2026-12-07: drizzle-orm 0.45.4 and drizzle-kit 0.31.11 over `better-sqlite3-multiple-ciphers` 13.2.0; the migrator runs at worker start (PLAN.md P1 Evidence).
5. ~~Whether the Notion connector import can supply per-block `created_time` (6.8).~~ Settled 2026-12-08 (P8): no. The HTML export carries no block times and the connector's page reads give them for pages and records only; MyNote makes no remote requests, so it cannot ask Notion's API itself.
6. Web version: whether MyNote should also run on the web, and what that changes (storage, sync, accounts, hosting). Not designed yet; discussed after the first release.
7. AI model for the in-app chat: cloud, local, or the user's choice (14.4).
8. Whether semantic search is needed on top of keyword search, and which embedding model handles Vietnamese well (14.4).
9. Trust model for user-defined blocks: which levels of 14.5 to offer, and how permissions are granted and revoked.
10. License for MyNote itself (for example MIT, Apache-2.0 or MPL-2.0), decided before the repository is made public, together with how outside contributions are accepted.
11. Long pages: render only the blocks near the view (virtualized or progressive rendering) so a 2,000-block page paints within 300 ms (§12.2), or relax that budget. BlockNote renders every block before the first frame; any approach must keep block IDs, block selection, undo and revealing a block from search or a link working (§3.7).
12. Translation provider for the long run (§14.6): the first one is Google Translate's undocumented web endpoint; whether to move to Google Cloud Translation (an API key), an AI model that reads the context sentence (§14.4), or an offline model once one covers English to Vietnamese well.

---

## 16. Changelog

- 2026-11-30: First draft.
- 2026-11-30: Scope tiers renamed Core / Next / On demand; order of work moved to PLAN.md (phases P1–P9). This changelog records design decisions only; progress lives in PLAN.md.
- 2026-11-30: Added `applied_batches` so resent change batches are applied once (§6.9, §6.10).
- 2026-11-30: Added tabs: a tab holds a view (main page + optional side peek) with its own history; only the active tab has editors, which keeps one page in at most one editor; tab state lives in `ui-state.json`, not in the workspace (§2.1, §8.3, §8.5, §9.2, A18).
- 2026-11-30: Stated the open-source vision and quality bar (goal 8). Editors are rooted at any block (`blocks.loadTree(rootId)`, `ApplyChangesRequest.rootId`), with the one-editor rule per subtree. Only one process writes a workspace; others may read it read-only. `packages/store` has no Electron imports and exposes a read API. Registry entries gain `markdown()`. Pages gain `aiExcluded`. Added future work for the Journal (§14.3), AI access (§14.4) and user-defined blocks (§14.5), and open questions 6–10.
- 2026-11-30: Added the optional password lock with on-disk encryption, a wrapped data key, a recovery key and automatic locking (§4.3, §2.1). The SQLite driver changes from `node:sqlite` (no encryption) to `better-sqlite3-multiple-ciphers` with Drizzle's better-sqlite3 driver (§5.1, §5.2). One workspace per person instead of user accounts.
- 2026-12-07: Toggle open/closed state is stored per block as the `open` UI-state prop (§6.3, §15.2). P1.6 also checks `rekey` in WAL mode (§5.2). The worker orders each change batch parents-first and keeps foreign keys checked per statement (§8.4).
- 2026-12-07: P2 block store: registry gains `pages` containment (the workspace root), `placementOnly` and the editor codec (§7.2); link content is styled text only, and only non-default values are stored (§6.3); table IDs are carried over by position until P4 (§7.2); the worker refuses changes outside the editor's root and writes nothing for unchanged blocks (§8.4); save retries, permanent failures and recovery files are specified (§8.4); the Drizzle gate keeps Drizzle on every path (§5.2); "no visible typing delay" is given a measurable meaning (§12.2).
- 2026-12-07: P3 pages and links: the 30-day purge window is settled; purge runs at open, and pages inside expired blocks move to the trash instead of being purged (§6.6); restore is for pages (§6.6); patches go before the first saved sibling that sorts after them, and editors are saved before an operation (§8.5); duplicate and Turn into → Page rows are specified (§8.7); the preload exposes `call` with an allow-list, the main process answers recovery, ui-state, clipboard and deep-link operations, and there is no application menu (§4.1); Copy link to block writes text only, deep links are checked against the workspace in the main process, and the protocol is registered by the installer (§9.1); Ctrl+T uses a title picker until P7, and closed tabs are kept in memory only (§9.2).
- 2026-12-07: P4 editing parity:
  - Simple tables keep the whole grid in one block, and table IDs are matched by content (§7.2, §15.1).
  - MyNote's block selection and its keys (§3.2).
  - The in-app clipboard format, pages pasted through the worker (a copy, or a move for the first paste of a cut), the order a paste is handled in, and the guard against page blocks without a page (§3.5, §8.7).
  - Migration paste is a slash-menu mode with SHA-256 IDs that never overwrite (§3.5).
  - Pages that end up where pages may not go move out in the same undo step (§6.5).
  - The fallback block's props (§7.4).
  - The Notion parser's mapping and the sample capture (§11.1).
- 2026-12-07: P5 databases:
  - Property types, value shapes and the rule that schema changes write one row and values are read under the new type (§6.7).
  - Filter operators, Vietnamese collation, groups listing every option, paging by a growing limit (§6.7).
  - Database blocks travel by ID like page blocks; deleting one is an ordinary soft delete, and its records are rescued to the trash when it is purged (§6.7).
  - The database block is not selectable in BlockNote and is an input island (§7.4).
  - TanStack Table v8 (§5.1).
- 2026-12-07: P1.6 spike results: `rekey` works in WAL mode; the online backup API refuses an encrypted source, so backups use `VACUUM INTO` (§11.4); Drizzle versions settled (§15.4). The renderer uses system fonts, since BlockNote's bundled Inter has no Vietnamese glyphs.
- 2026-12-08: P6 media:
  - Asset writes, deduplication and repair, the media types shown as images (SVG is a file), `source` values, and the rule that unknown or unreferenced assets are reported or kept, not refused or deleted (§6.9, §6.11).
  - The asset protocol is a privileged scheme on the app's session only, allowed by the URL policy and the page's `img-src` (§6.9).
  - Main-only worker operations (§4.1).
  - The link menu's placement rules; the preview fetcher's guards in detail (every DNS answer public, connected address checked, embedded IPv4 forms refused); YouTube's player gets its own origin as referrer (§10).
  - Media block props and caption editing outside the editor (§7.4).
  - Test builds can point previews at a local server and keep player windows offline (§10).
- 2026-12-08: P7 search:
  - Prefix indexes on `blocks_fts`, and a second index that keeps accents, `blocks_fts_exact`, for queries typed with accents (§6.9, §6.10, §6.11).
  - Page titles are matched directly, block text is read newest first and ranked by a score instead of bm25, with fixed limits (§6.9).
  - `search_text` is NFC, rewritten once at open for older rows (§6.2).
  - The search dialog and its keys; Ctrl+T and the tab strip's **+** open it for a new tab (§6.9, §9.2).
  - The reveal highlight is drawn by a style rule, not a class on the block (§6.9).
- 2026-12-08: Renderer folders by purpose (`styles`, `ui`, `services`, `shell`, `page`, `dialogs`, `editor`, `blocks`) with one-way imports checked by lint, the first step of the UI redesign in docs/UI-REDESIGN.md (§4.2).
- 2026-12-08: Theme setting (Light / Dark / System) through `nativeTheme.themeSource`, stored in `ui-state.json`; the prototype's design tokens, with BlockNote's colours mapped to them (§9.3).
- 2026-12-08: Shell layout from the prototype: tab strip on top, a bar per main view with the breadcrumb, save status, backlink count and page menu; no status bar; a page in the trash or deleted is explained in its tab with Restore / Go back / Close tab (§9.2).
- 2026-12-08: Sidebar from the prototype: workspace header, Search and New page at the top, trash count, Ctrl+\ closes it, and the left edge shows it floating while closed (§9.1).
- 2026-12-08: Page layout from the prototype: loading a page answers its created and edited times, shown under the title; a 760 px column that widens for a database; record properties with type icons; "Linked from" folds away (§8.1).
- 2026-12-08: Side peek bar with its own save status and page menu; the separator is focusable and resizable with the keyboard, and a double-click resets the width (§9.1).
- 2026-12-08: Search results grouped into Pages and Blocks with the keys in a footer; the page picker, trash and paste report share the same rows (§6.9).
- 2026-12-08: Database and media blocks restyled from the prototype: option colours come from theme tokens (four added for MyNote's brown, orange, yellow and pink), Status options are round pills with a dot, the view's filters show as removable chips under the tabs, and table headers carry their type's icon (§6.7).
- 2026-12-08: The prototype's motion (page, tab, side peek, breadcrumb, filter chips), with one reduced-motion rule for the whole renderer; the UI redesign in docs/UI-REDESIGN.md is complete (§9.3).
- 2026-12-08: Safe ZIP reader and tolerant HTML parser in `@mynote/import/files` (worker only), with what a real Notion export looks like; per-block creation times from Notion settled as unavailable (§6.8, §11.2, §15.5).
- 2026-12-08: Notion HTML export import: sidebar Import menu, two-pass conversion, `writeImport` in one transaction with `import_runs` and `import_origins` (migration `0005_imports`), and an import report (§6.9, §11.2).
- 2026-12-08: Backup and restore as built: `VACUUM INTO` folder with `backup.json`, restore checks, a new workspace ID for a copy whose ID is already known here, and the workspace menu with recent workspaces (§11.3, §11.4).
- 2026-12-08: Native archive: export everything, open as a new workspace after checking the whole archive, switch to it (worker restart, `settings.json`) (§11.3).
- 2026-12-08: Markdown (files, ZIP, folder) and CSV imports; folders read without leaving them (real paths checked); CSV column dialog with date order and decimal separator (§11.2).
- 2026-12-09: Notion parity (P11) added before the Journal, which becomes P12 (AI access P13, user-defined blocks P14): divider, code, quote, callout, equations and column layouts, built without `@blocknote/xl-*` (§13).
- 2026-12-09: Release validation (P10): the manual Windows checklist, license notices generated from the bundles, in-app budgets measured (cold start, 2,000-block page, memory) without vsync in test windows; the 2,000-block first paint is over budget and depends on virtualized rendering (§12.1, §12.2).
- 2026-12-09: Password lock as built: scrypt-wrapped data key in `mynote.keys.json`, HKDF-derived keys, encrypted and keyed-name asset files, crash-safe turn on and off, the password screen and Settings dialog, locking on idle (default 15 minutes, computer idle time), sleep and screen lock, sealed recovery files, encrypted backups; archives stay unencrypted, with a warning (§4.3, §11.3, §11.4).
- 2026-12-09: Notion parity, first types: divider, quote and code block become stored types (BlockNote's own blocks), imported as themselves from Notion exports, Notion paste and Markdown instead of fallback boxes; code highlighting with `@blocknote/code-block` (Shiki, offline); blocks that hold no children push nested blocks back out in the editor; inline code drops other styles when opened, and a page that cannot be built shows a notice instead of a blank window (§7.4).
- 2026-12-09: "Wrap code" per code block (on by default as in Notion; off is stored as `wrap: false`), from the Notion export's `code-wrap` class and Notion paste (§7.4).
- 2026-12-09: Code blocks edited as in Notion: a searchable language picker with recent languages, new blocks in the last language, ``` without a space, line indent and outdent, Ctrl+A, ArrowDown out of the last block; code pasted from Markdown, web pages, chat apps and VS Code becomes code blocks; no code block can hold a language the editor does not know (§7.4).
- 2026-12-09: Code languages are MyNote's own list (85, Notion's included) with Shiki loaded directly instead of through `@blocknote/code-block`; an unknown language opens as plain text instead of failing the page (§7.4).
- 2026-12-09: Boxes already stored for dividers, code and quotes are upgraded to those types at open, once per upgrade version; `---` before a line's text inserts the divider above instead of replacing the line (§7.4).
- 2026-12-09: Callout as a stored type (MyNote's own block, drawn with BlockNote's frame): an emoji icon, a colour, blocks inside; from Notion exports, Notion paste and GitHub alerts, and stored callout boxes upgraded at open (upgrade version 2); the page icon picker moves to `ui/` for both (§7.4, §11).
- 2026-12-09: Block and inline equations (KaTeX, offline) on BlockNote's source-with-preview support: from the Notion export, Notion paste and Markdown `$$`/`$`; `$$…$$` typed and Ctrl+Shift+E make inline ones; stored equation boxes upgraded at open (upgrade version 3); Escape in an equation's popup no longer selects the block (§6.3, §7.4, §11).
- 2026-12-09: Column layouts on BlockNote's layout blocks: `columnList` and `column` stored types with width shares, pages allowed in columns, from the Notion export and Notion paste instead of flattening; made from the slash menu or by dragging a block beside another, resized from the gap, moved with Ctrl+Shift+←/→, unwrapped from a block's handle menu (§6.5, §7.4, §11). Pages imported before keep their flattened blocks (the export no longer has their columns in the workspace); importing them again brings the columns.
- 2026-12-09: Block selection with the mouse, as in Notion: the handle selects its block, a box dragged from empty space selects what it touches (Shift flips it), Shift+click and Alt+Shift+click extend and toggle, Ctrl+/ opens the block menu. The selection becomes a set that may skip blocks; every block action applies to all of it in one undo step, Move to through a new `blocks.moveMany` operation (§3.2).
- 2026-12-10: Blocks are dragged with mouse events instead of BlockNote's native drag and drop, so the wheel scrolls during a drag (Windows sends no wheel events during a native drag); MyNote draws the drop line and the preview (§3.2).
- 2026-12-10: Images keep a resized width (`width` prop, from the Notion export too) set from a bar on their right edge, and show the caption line only once a caption is added, edited in place as an input island that ProseMirror leaves alone (§7.4).
- 2026-12-10: Equations as Notion edits them: `$$` around existing text (inline code included), clicks in an open source land where pressed, opening selects the whole source, TeX colours from Shiki; Repair from a Notion export gives earlier imports their inline equations and image widths, and editor patches refresh blocks changed in place (§7.4, §8.5, §11.2).
- 2026-12-10: Link mentions as Notion shows them: the paste menu in Notion's order with Mention highlighted and keys, web mentions with the site's icon, author and title and a hover card from stored data, Notion paste of link mentions, Turn links into mentions for links whose text is their address (page and workspace), and hidden test windows record web links instead of opening the browser (§7.4, §10).
- 2026-12-10: Links and web tabs planned as P12 (the Journal becomes P13, AI access P14, user-defined blocks P15): a menu on every link with Copy link and Open link as a Chrome profile, and private web tabs (one in-memory session, closed for good when MyNote closes) with a start page of saved sites. The rule on remote requests changes when P12.2 is built.
- 2026-12-10: The link menu (P12.1): right-click on a mention, bookmark, embed or link in text opens it in the browser, as a Chrome, Edge or Brave profile (read from the browser's `Local State` each time; the renderer gets one-time tokens), copies it, and for mentions refreshes the preview, shows it as a URL, bookmark or embed, or removes the link; Copy link replaces ↻ in the mention's card. New bridge operations `links.browsers` and `links.openIn`; shared menus gain submenus, avatars and hints.
- 2026-12-10: Web mentions are found by their address: `search_text` adds the URL of every web mention in a block after its text (hidden terms, never in snippets), version 3 rewrites older rows at open (§6.2).
- 2026-12-10: Web tabs (P12.2): a click on a link opens a private web tab in the tab strip (Ctrl+click: the browser); one in-memory `WebContentsView` session for all web tabs, refusing permissions, downloads and non-web schemes; a snapshot stands in for the page under dialogs and menus; web tabs are never saved and close with the app. The rule on remote requests (§4.1) now names web tabs as a separate, isolated session. New bridge operations `web.*` and the `mynote:web-tab` event; the new-tab dialog gains a Start page row above the pages.
- 2026-12-10: The web tab bar's menus are native (`menu.popup`), so the page is no longer hidden behind a snapshot when they open; Open in browser is one button that lists the browser profiles; the Private mark is gone.
- 2026-12-10: Saved sites (P12.3): a `saved_sites` table in the workspace (migration `0006_saved_sites`, icons as assets with source `site`), `sites.*` bridge operations, the start page's grid and ★ in the web bar. The archive format moves to version 2 with `sites.json`; version 1 archives still open.
- 2026-12-10: Desktop app basics planned as P13 (the Journal becomes P14, AI access P15, user-defined blocks P16): tabs in the window's title bar, page tabs kept alive so switching back is instant (this will change "Only the active tab is live", §9.2, when built), zoom and pinch zoom of the page area only, find in page, and spellcheck with its settings.
- 2026-12-10: Title bar (P13.1): the window draws no title bar; the top row (sidebar head and tab strip) is the title bar, with Windows' buttons over its right end and drag regions in its gaps; every overlay is `no-drag`; the window's bounds are kept per device in `settings.json` (§9.2).
- 2026-12-10: Kept tabs (P13.2): the four most recently shown page tabs keep their editors alive while hidden, out of the document, and come back as they were; one page is still in one editor (a hidden copy is dropped); reading positions are kept as a block and an offset, restored invisibly and held while content above lays out (§8.5, §9.2).
- 2026-12-10: Zoom (P13.3): Ctrl +/−, Ctrl+scroll and Ctrl+0 zoom the page area only, by Chrome's steps. Note pages share one level per device (`pageZoom` in `ui-state.json`, operations `pageZoom.get` and `pageZoom.set`) applied as CSS `zoom` on the page column; web tabs zoom per site through Chromium, in the private session only (web tab commands `zoomIn`, `zoomOut`, `zoomReset`; status `zoom`; event `zoomed`). Chrome's indicator opens inside the bar so it never needs to cover a web page. Code that places elements inside a page from screen pixels divides by the page's zoom; the slash menu's positioning rules are MyNote's own copy (`@floating-ui/react` is now a direct dependency, at BlockNote's version) (§9.2).
- 2026-12-10: Pinch zoom (P13.4): a touchpad pinch magnifies the page area without reflow, 100 % to 300 %. Note pages scale their scroll area with a transform inside a clipping frame, told apart from Ctrl+scroll by the Ctrl key's real state and the size of the steps; code that places elements from screen pixels now accounts for the pinch too (`drawScale`, `fixedSpace`). Web tabs turn on Chromium's own pinch (`setVisualZoomLevelLimits`) (§9.2).
- 2026-12-10: Find in page (P13.5): Ctrl+F opens a find bar for the active tab. Note pages are searched by MyNote (per-word accent rules, matches anywhere in words, CSS Custom Highlight API, toggles opened for the current match); web tabs use Chromium's find through new operations `web.find` and `web.stopFind` and a `found` event, with the bar in a row that moves the page down. Ctrl+F, Ctrl+G and F3 in a web page reach MyNote (§9.2).
- 2026-12-10: Search rules (P13.5b): the accent rule is now letter by letter, *the marks typed must be there, the ones not typed are free* (a partly accented word such as "thê" finds thế and thề; before, any mark made the whole word exact). New toggles Match case, Match whole word and Match accents in Ctrl+F and Ctrl+K, kept per device (`findOptions` in `ui-state.json`, operations `findOptions.get` and `findOptions.set`; `search.query` and `web.find` take them). A partly accented word asks `blocks_fts_exact` for its Vietnamese spellings joined by OR, so queries typed with accents still use that index; a regular expression per word rejects most candidates before the rules (§6.9).
- 2026-12-10: Spellcheck (P13.6): Windows' own spell checker through Chromium, never a downloaded dictionary (§4.1); Settings › Spellcheck with on/off, languages and the personal dictionary, kept per device (`spellcheck` in `settings.json`; operations `spellcheck.get`, `spellcheck.set`, `spellcheck.addWord`, `spellcheck.removeWord`, `spellcheck.replace`, `edit.run`); the right-click menu on text is MyNote's, opened from Chromium's context menu event (`mynote:text-menu`), so a link in text no longer cancels its right-click; code, inline code and equations are not checked; the first press into an editor is left to the browser, so Chromium checks the text already on the page (§9.4).
- 2026-12-10: The tab menu (P13.7) gains Close other tabs, Close tabs to the right and Reopen closed tab; tabs closed together reopen one at a time (§9.2). The Windows 11 Mica background is not built.
- 2026-12-10: Web tabs allow the full screen permission (videos), and only that one; the window goes full screen with the page covering it (§10).
- 2026-12-10: Imported web addresses (P11.12): Notion embeds in an export, and bookmarks, embeds, Drive files and YouTube videos in a Notion paste, become bookmarks or embeds; Notion's built-in page icons become emoji (`icon-dropped` reports the rest); boxes pasted before are upgraded at open (version 4), and Repair from a Notion export fixes earlier imports (§11).
- 2026-12-13: Links in table cells: a link pasted in a cell offers Mention or URL, a mention in a cell shows as a URL only, and Turn links into mentions (page and workspace) reaches table cells (§10).
- 2026-12-13: Page layout: the side peek shows a page in the same column as a tab instead of filling its panel, and a page's layout (width in percent, alignment, Default) is set from the page menu and followed by every view (§9.2).
- 2026-12-15: Journal redesigned (§14.3): one Journal per workspace, not a page; the week is the unit of editing (`journalWeek`, set up with seven `journalDay` layout blocks), with free week-level blocks read before the days; months and years hold whole weeks by their Thursday; an Edited pages mode lists each day's edited pages and tints the changes in the side peek, built on a first part of the edit history (§14.1); topics become a tree defined on the Journal and assigned to any block or page through an optional `topics` prop declared once in the registry, many to many and inherited downwards; Ctrl+Shift+D opens the topic picker; Notion conversion merges weeks cut by month boundaries and keeps big items at week level. Schema impact: the history table.
- 2026-12-15: History is kept per day (§14.1): one `block_history` row per block per local day with the block as it was before that day's first change, written with every save and page operation; built in P14. Topics get a derived `block_topics` table from the start, and the topic view's query is specified, with an optional source of untagged blocks that mention a tagged page (§14.3). The Journal's performance risks are listed with how each is measured and the optimizations to apply if a budget is missed, and Journal budgets with a three-year fixture are added (§12.2).
- 2026-12-15: Journal tabs and contents (§14.3): several Journal tabs, each with its own position, mode and history, one week live in one editor at a time; Ctrl+J goes to the Journal tab used last. Pages and databases are never placed inside the Journal, nor created from it: its slash menu and Turn into offer neither, and a pasted or dropped page block becomes a mention.

---
- 2026-12-16: The Journal's weeks view shows one week at a time (§14.3): a month button over the week opens a panel of months and their weeks, ‹ › and Ctrl+Alt+← → step a week, and each move is a step in the tab's history (`View.journalWeek` names the week shown). The month view has the same header. Only the shown week is a live editor, which replaces the editors built near the screen and released far from it.
- 2026-12-16: The Journal has a ⋯ menu (§14.3): turning links into mentions in the week shown or in the whole Journal, Manage topics and the zoom. Turn links into mentions now reaches the Journal's blocks (a week stands for a page) and can be kept to one subtree (§11).
- 2026-12-17: Images open in a large viewer that zooms at the pointer (§7.4).
- 2026-12-17: Ctrl+C on one image block puts the picture on the clipboard beside the block, which MyNote's paste reads back through the main process (§3.5).
- 2026-12-17: Images can be copied from a hover button (§6.9, §7.4).
- 2026-12-17: The Journal's views take a touchpad pinch as pages do (§9.2), and its read-only views draw web mentions as a page does (§14.3).
- 2026-12-19: Vocabulary view built (§14.6, P15.7): `View.study` (the vocabulary's search, filters and sort, kept with the tab); `terms.list` (`listTerms`) and the term count in `study.get`; search, filters and sort in the renderer with §6.9's rules; meanings typed in place; the sidebar's Vocabulary row and the English page's Vocabulary button.
- 2026-12-19: Collecting built (§14.6, P15.5): `sentenceAround` in the model; `terms.collect` and `terms.update` (`collectTerm`, `updateTermMeaning`); Ctrl+Shift+C, Collect in the right-click menu and in the translation card on pages under the study; the meaning card with the translation filled in when translation is on; refused selections with a notice.
- 2026-12-19: Chips and the term view built (§14.6, P15.6): `terms.forPage`, `terms.get`, `terms.removeFromPage`, `terms.delete`, `terms.restore`; `terms.update` also renames and sets the status (`updateTerm` replaces `updateTermMeaning`); the chip row with its fold, hover card and menu; the term view in the side peek or a tab with its note editor; `locateBlock` opens a term as its own page; Enter on a known term's collect card opens it.
- 2026-12-19: English study's structure built (§14.6, P15.4): `study` (a page type that is never moved, duplicated or trashed), `vocabulary` (hidden from editors) and `term` (with a `phrase` prop); `term_sources` with triggers and a unique index on live terms' keys (migration `0009_term_sources`); a term's meaning in `search_text` (version 4); English in the sidebar, set up from a dialog.
- 2026-12-19: Translate anywhere built (§14.6, P15.3): the renderer's card for MyNote's own pages; Ctrl+Shift+X and Translate in the text menu, opening the setting while off; the web tab's card (`WebTranslationCard`, a data-URL page with its own preload `card.cjs`); a native right-click menu on web pages (editing, Copy, Translate).
- 2026-12-19: Translation provider and settings built (§14.6, P15.2): `src/main/translate.ts` with the provider interface and Google Translate's public web endpoint, pieces and the cache; Settings › Translation (`translation` in `settings.json`); `translation.get`, `translation.set` and `translation.translate` with their failure codes; `dt=bd` not used.
- 2026-12-19: P15.1 spike (§14.6): the web tab's translation card is a kept `WebContentsView` above the page's view, never focused, transparent around the card, in its own session with a two-call preload; a frameless child window was set aside. The selection is read in an isolated world of the main frame; a selection inside a frame is translated from the right-click menu (its `context-menu` params), which web tabs gain in P15.3. Ctrl+Shift+X and Ctrl+Shift+C matched on `code`; in web tabs only Ctrl+Shift+X is taken from the page.
- 2026-12-19: English study and translation planned as P15 (AI access becomes P16, user-defined blocks P17), §14.6: one study area per workspace beside the Journal, holding ordinary pages and a Topics database; phrases collected with Ctrl+Shift+C into `term` blocks in a `vocabulary` (unique by key, with the sentences they came from, a meaning and a free note), shown as chips under the page's title with a card on hover and the term in the side peek, and listed in a vocabulary view; translation of selected text on request (Ctrl+Shift+X) everywhere, web tabs included, through a provider in the main process, first Google Translate's public web endpoint. The rule on remote requests (§4.1) names translation as the second exception; Chrome's Translator API is not available in Electron 45. Open question 12.
- 2026-12-19: Keyboard shortcuts can be changed in Settings (§9.5, P13.9): one command table in `shared/shortcuts.ts` read by the renderer's key handler, the main process's web tab keys and every label; keys stored by `code` under `shortcuts` in `settings.json`, only the changes; `shortcuts.get` and `shortcuts.set`; one key per changed command, a used key moved on request, editing keys refused. `zoomKey` and `isAppShortcut` replaced by the table.
- 2026-12-19: Ctrl+Shift+H applies the last text or highlight colour used, as in Notion (§9.5); a fixed editor key.
- 2026-12-19: Lock page (§6.3, P13.10): `locked: true` in a page's props, set by `pages.update` and reported by `blocks.resolve`; enforced in the page's editor (ProseMirror not editable, document changes refused except store patches, input guard, handle menu with Copy link to block only), not by the store. Collecting and translating are unaffected: they never write to the page.

## References

- Notion engineering: [The data model behind Notion's flexibility](https://www.notion.com/blog/data-model-behind-notion), [Sharding Postgres at Notion](https://notion.com/blog/sharding-postgres-at-notion), [How we sped up Notion in the browser with WASM SQLite](https://www.notion.com/blog/how-we-sped-up-notion-in-the-browser-with-wasm-sqlite), [Creating the Notion API](https://www.notion.com/blog/creating-the-notion-api)
- Notion help: [Writing and editing basics](https://www.notion.com/help/writing-and-editing-basics), [Export your content](https://www.notion.com/help/export-your-content); API reference: [Block](https://developers.notion.com/reference/block), [View](https://developers.notion.com/reference/view)
- Encryption: [better-sqlite3-multiple-ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers), [SQLite3 Multiple Ciphers](https://utelle.github.io/SQLite3MultipleCiphers/)
- Notion custom blocks: [Overview](https://developers.notion.com/custom-blocks/overview), [Security](https://developers.notion.com/custom-blocks/guides/security)
- BlockNote: [Custom blocks](https://www.blocknotejs.org/docs/custom-schemas/custom-blocks), [Custom inline content](https://www.blocknotejs.org/docs/custom-schemas/custom-inline-content), [Editor events (`onChange`, `getChanges`)](https://www.blocknotejs.org/docs/reference/editor/events), [Paste handling](https://www.blocknotejs.org/docs/reference/editor/paste-handling), [Cursor and selections](https://www.blocknotejs.org/docs/reference/editor/cursor-selections), [License](https://github.com/TypeCellOS/BlockNote/blob/main/LICENSE.txt)
- Drizzle: [Get started with SQLite](https://orm.drizzle.team/docs/get-started-sqlite), [Releases](https://github.com/drizzle-team/drizzle-orm/releases)
- Prisma: [Database drivers](https://www.prisma.io/docs/orm/v6/overview/databases/database-drivers), [Prisma 7 changes (AMA)](https://www.prisma.io/blog/prisma-7-ama-clearing-up-the-why-behind-the-changes), [Prisma ORM 7.3.0](https://www.prisma.io/blog/prisma-orm-7-3-0)
- [fractional-indexing](https://github.com/rocicorp/fractional-indexing)
- SQLite: [FTS5](https://www.sqlite.org/fts5.html), [Application file format](https://www.sqlite.org/appfileformat.html)
- Electron: [Process model](https://www.electronjs.org/docs/latest/tutorial/process-model), [Security](https://www.electronjs.org/docs/latest/tutorial/security), [Clipboard](https://www.electronjs.org/docs/latest/api/clipboard)
- [Playwright Electron](https://playwright.dev/docs/api/class-electron), [TanStack Table](https://tanstack.com/table/latest), [electron-vite](https://electron-vite.org/guide/), [electron-builder](https://www.electron.build/)
- 2026-12-15: Journal week editor settled by the P14.1 spike (§14.3): `journalDay` stays a BlockNote layout block, guarded by the editor so a day never goes away or unwraps; the store allows a day's deletion and checks dates and uniqueness instead of a count. The Journal view is named in a tab by the Journal's block ID, like a page; weeks are live editors within one screen of the view and released beyond three.
- 2026-12-15: Journal days have no handle and stay in date order below the week's own blocks (editor guard; a misordered week is put right when opened); the Journal view follows `design/journal.html` (month headings only, the week's number and days, Today in the bar, a Today tag, lines for skipped weeks with Write in this week) (§14.3).
- 2026-12-15: Journal view settled in P14.3 (§14.3): year and month headings, the week's own title typed beside its heading, Today and Ctrl+J, and Journal tabs restored at their week and named by its month (`View.journalWeek`). The view anchors its own place; a hidden Journal tab is not kept beside another Journal tab, rather than keeping both at different weeks.
- 2026-12-15: Pages kept out of the Journal in the editor (§14.3, P14.2): a page or database pasted into a week becomes a paragraph mentioning it, a cut one is restored to its place, and a page dragged from the sidebar onto a week becomes a mention without moving.
- 2026-12-16: Edit history built (§14.1, P14.4): a third index on `day`; the page of a row is taken after the change; a block created that day stays created through a delete and an undo; imports, the Journal's set-up and work at open are not recorded; purging also deletes rows counted under a purged page. Archives carry the history from format version 3 (§11.3), and the workspace check covers it (§6.11).
- 2026-12-16: Edited pages built (§14.3, P14.5): the day the history began is kept in `meta` (`history_since`); days before it are approximated from created, edited and deleted times, imports left out; the page opened from a row shows the day's changes in a bar above it, with removed blocks listed there instead of drawn in the page.
- 2026-12-16: Read-only views built (§14.3, P14.7): a Journal tab's mode in `View.journal` (month, year, topic with its filters), saved with the tab; stored blocks drawn without editors; month and year views reading weeks by their Thursday; the topic view in five steps, read six weeks at a time; a chip's press and a page's topics open the topic view, and the Journal's Topics opens it too (Manage topics moved to its bar). "On this day" left out.
- 2026-12-16: Notion journal conversion built (§14.3, P14.8): planned in the model, previewed with every guess for review (labels read by their row's place, weeks without a table, copied week pages, headings naming a day), written in one transaction that copies and leaves the source as it was, refuses a changed source or a second run, and checks the text written against the plan.
- 2026-12-16: Topics built (§14.3, P14.6): the tree on the Journal's props with its own operations; the `topics` prop added to every type by the registry (not the root or the Journal); `block_topics` kept by triggers (migration `0008_block_topics`) and checked by `checkWorkspace`; IDs the tree does not define dropped from editor saves and refused by page operations; one chip per tagged line drawn from `data-topics`; the picker, page topics under the title, and Manage topics from the Journal's bar.
