# MyNote

An offline, Windows-first desktop note app built from blocks: nested pages, toggles, simple tables, databases, images and files, links to any block, full-text search that understands Vietnamese, and an optional password lock that encrypts everything on disk. Your notes stay in one local SQLite file. MyNote makes no network requests except link previews you ask for.

It is built to release quality, to be published as open source. The design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); the order of work and progress are in [PLAN.md](PLAN.md); how to build and test it is in [CLAUDE.md](CLAUDE.md).

## Install

There are no published releases yet. Build the installer from source:

```
pnpm install
pnpm package:win
```

This writes `MyNote Setup <version>.exe` to `apps/desktop/release`. Run it. It installs for your Windows account only (no administrator rights needed), and lets you choose the folder. The installer is not code-signed yet, so Windows SmartScreen may warn the first time: choose **More info → Run anyway**.

The installer also registers `mynote://` links, so a link to a block copied from MyNote opens it from anywhere in Windows.

Uninstalling (Settings → Apps) removes the program and leaves your notes where they are.

Requirements: Windows 10 or 11, 64-bit. To build: Node.js 24 (22.16 or later works) and the pnpm version pinned in `package.json`.

## Where your notes live

Everything is in your Windows profile, in `%APPDATA%\MyNote`:

| Path | What it is |
|---|---|
| `workspace\mynote.sqlite` | The workspace: every page and block (with `-wal` and `-shm` files while MyNote runs). |
| `workspace\assets\` | Images and files you added, one file per content (named by its SHA-256). |
| `workspace\mynote.keys.json` | Only with the password lock on: the encrypted data key. Never the password. |
| `settings.json` | This computer's choices: which workspace to open, recent workspaces, lock timing. |
| `ui-state.json` | Open tabs, views and the theme. |
| `recovery\` | A page's text after a save failed for good, offered again at the next start. |

You can keep a workspace elsewhere: restore a backup or open an archive into another folder, then switch to it from the workspace menu (the workspace name at the top of the sidebar). The menu lists the default workspace and the ones you opened recently.

Only one MyNote window uses a workspace at a time (`mynote.lock`). Do not copy or sync `mynote.sqlite` while MyNote is running; make a backup instead.

## Backup and restore

In the sidebar, **Import & export**:

- **Back up now** writes a folder `MyNote backup YYYY-MM-DD HH-mm` wherever you choose: a copy of the database, the asset files and `backup.json` with a checksum of every file. You can keep editing while it runs. A backup of a locked workspace stays encrypted and opens with the same password or recovery key.
- **Restore a backup** asks for a backup folder, then an empty folder. Every file is checked before anything is written; the restored copy opens in the new folder, and you choose whether to switch to it. Your current workspace is never replaced.
- **Export everything (MyNote archive)** writes one ZIP holding every block (trash included), every file and checksums, for keeping or moving to another computer. **Open a MyNote archive** turns one into a new workspace. Archives are not encrypted, even with the password lock on; MyNote warns before writing one.

## Password lock

**Settings → Password lock** encrypts the database, its search index and every stored file with a key that only your password (or the recovery key shown once when you turn the lock on) can unlock. MyNote then starts on a password screen, and locks itself after the idle time you choose, when the computer sleeps or locks, and with Ctrl+L. Without the password and the recovery key the notes cannot be recovered by anyone, including you: keep the recovery key somewhere safe.

## Import

**Import & export** in the sidebar:

| Source | What arrives | Limits |
|---|---|---|
| Notion export (HTML, as the ZIP Notion gives you or its unzipped folder) | Pages with their nesting, databases with typed properties and records, images and attachments, links between pages | 20,000 pages, 500,000 blocks, nesting 64 deep |
| Markdown files (.md, or a ZIP of them) and Markdown folders | One page per file, nested by folder; links between files become mentions; images next to the files are stored | 20,000 pages, 500,000 blocks; files over 8 MB are skipped and reported |
| CSV as a database | A database; you pick the title column and each column's type | 64 MB, 100,000 rows, 200 columns |
| Pasting from Notion | Blocks with styles, toggles, tables and mentions | 8 MiB of clipboard data, 2,000 top-level blocks |

Every ZIP is checked before anything is read: at most 100,000 entries, 512 MiB per file and 16 GiB in all, and no names that point outside the archive. A single stored image or file can be up to 100 MB. Each import is written in one step: it arrives whole or not at all, and a report lists what was changed or left out (Notion views, formulas and relations, for example, keep only their displayed text).

## Reading your data without MyNote

Your notes are never locked into the app.

**Without the password lock**, `mynote.sqlite` is an ordinary SQLite 3 database. Open a copy (or the file while MyNote is closed) with any SQLite tool, such as the `sqlite3` command-line shell or DB Browser for SQLite. Everything is in the `blocks` table:

| Column | Meaning |
|---|---|
| `id` | The block's ID (a UUID). `mynote://` links name it. |
| `type` | `page`, `paragraph`, `heading`, `toggleListItem`, `table`, `database`, `image`, … |
| `parent_id` | The block it sits in: a page, a toggle, a list item. Pages sit in pages; the top-level pages sit in the workspace root. |
| `sort_key` | Order among siblings: sort by it as text (then by `id`). |
| `text` | The block's plain text; a page's title. |
| `content`, `props` | JSON: the formatted text, and type-specific details (heading level, checked, a page's title and icon, a database's columns, a record's values, an image's asset ID). |
| `created_at`, `updated_at`, `deleted_at` | Milliseconds since 1970. A block with `deleted_at` set is in the trash. |

For example, the titles of the top-level pages and then the text of one page, in order:

```sql
SELECT id, text FROM blocks
WHERE type = 'page' AND deleted_at IS NULL
  AND parent_id = (SELECT id FROM blocks WHERE parent_id IS NULL)
ORDER BY sort_key, id;

WITH RECURSIVE tree(id, depth, path) AS (
  SELECT id, 0, sort_key || ' ' || id FROM blocks WHERE parent_id = :page AND deleted_at IS NULL
  UNION ALL
  SELECT b.id, t.depth + 1, t.path || '/' || b.sort_key || ' ' || b.id
  FROM blocks b JOIN tree t ON b.parent_id = t.id
  WHERE b.deleted_at IS NULL AND b.type <> 'page'
)
SELECT substr('                ', 1, depth * 2) || b.text AS line, b.type
FROM tree t JOIN blocks b USING (id) ORDER BY path;
```

Images and files are in `workspace\assets\<first two characters>\<sha256>`; the `assets` table gives each one's media type and size, and an image block's `props` names its asset ID.

**With the password lock on**, the database and files are encrypted (SQLite3 Multiple Ciphers and AES-256-GCM) and ordinary tools cannot open them; that is the point. To read them elsewhere, unlock MyNote and use **Export everything**: the archive is a ZIP of JSON Lines files (`blocks/*.jsonl`, one block per line with the columns above in camelCase, except the derived `text`) and the files under `assets/`. Or turn the lock off in Settings, which gives back a plain workspace.

## License

MyNote's own code is open source (license to be chosen before the first release). The installed app includes `THIRD-PARTY-NOTICES.txt`, with the license of every package it ships (BlockNote under MPL-2.0, and others under MIT, Apache-2.0, BSD and ISC), generated from what the build actually bundles, next to Electron's and Chromium's notices.
