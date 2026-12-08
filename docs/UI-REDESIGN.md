# UI redesign plan

Bring the desktop app's look in line with the prototype in [design/ui-prototype.html](../design/ui-prototype.html), and give the renderer a folder structure that says what each file is for.

Status: **all stages done** (folders and import rules; tokens and theme; building blocks; shell layout; sidebar; page; side peek; dialogs; database and media; motion and final pass). When a stage starts, record it in [PLAN.md](../PLAN.md) and in the changelog of [ARCHITECTURE.md](ARCHITECTURE.md), as for any phase.

## 1. Decisions

| Question | Decision | Why |
|---|---|---|
| UI library | No Tailwind, no shadcn. Keep CSS modules and CSS variables. | The prototype is written in plain CSS with variables, so it ports to CSS modules almost rule for rule. Tailwind's global reset (preflight) fights BlockNote's and Mantine's styles. shadcn brings Tailwind and Radix as a second component system next to Mantine. |
| Components from a library | Only where the app's own components fall short, and then Mantine's (already bundled by `@blocknote/mantine`). No Radix. | One component system besides our own, not two. |
| Icons | Port the prototype's SVG symbols into one `Icon` component. No icon package. | No new dependency, and the icons match the design exactly. `lucide-react` (ISC) stays an option if many more icons are needed later. |
| Theme switch (Light / Dark / System) | The main process sets `nativeTheme.themeSource` and stores the choice in `ui-state.json`. CSS keeps using `prefers-color-scheme`. | `themeSource` changes `prefers-color-scheme` in every window and the native window background together, so there is no white flash at start and no second theme mechanism in CSS. BlockNote and Mantine follow the same media query. |
| Features the prototype shows but the app lacks | Import, Back up and the workspace menu stay hidden until P8 builds them. No buttons that do nothing. | Release quality on `main`. |
| Prototype-only content | Not copied: sample data, the "UI prototype" banner, the placeholder editor, Alt+T / Alt+W shortcuts (the app keeps Ctrl). | |
| Test hooks | Every `data-testid`, accessible name and `data-*` state attribute the E2E tests use stays, or moves to the new element in the same change. | The 41 E2E tests are the safety net for the redesign. |
| Restructure first | Moving files is a separate commit with no visual or behaviour change. | A move mixed with restyling cannot be reviewed. |

## 2. Folder structure

### 2.1 Today

`src/renderer/app/` holds 28 files of every kind side by side: the shell, dialogs, the page view, shared widgets, worker calls and module-level stores. Four dialogs borrow `PagePicker.module.css`, and `Popover` lives in `blocks/database/` although media uses it too. `src/renderer/editor/` is flat as well (19 files).

### 2.2 Target

```
src/renderer/
  main.tsx                     entry: styles, theme, <App />
  index.html
  styles/
    tokens.css                 colours, fonts, radii, shadows, easing (light and dark)
    base.css                   reset, body, focus ring, scrollbars
    motion.css                 shared keyframes; prefers-reduced-motion
  ui/                          presentational building blocks: React only, no bridge, no stores
    islands.ts                 marks regions that handle their own input (database cells, popovers)
    icon/                      Icon.tsx, icons.tsx (all 41 of the prototype's symbols)
    button/                    Button.tsx, IconButton.tsx, Kbd.tsx, Button.module.css
    dialog/                    Dialog.tsx (scrim, focus trap, Escape), Dialog.module.css
    menu/                      Menu.tsx, Menu.module.css
    popover/                   Popover.tsx, Popover.module.css
  services/                    non-visual modules shared by everything
    bridge.ts                  call() / request()
    workspace.ts               open workspace, revision counter
    targets.ts                 labels and states of referenced pages
    navigation.ts              opening pages and blocks from anywhere
    notices.ts                 notice store
    page-actions.ts            page operations outside an editor
    theme.ts                   theme choice
  shell/                       the window frame
    App.tsx                    composition only: startup, workbench, dialogs
    App.module.css
    sidebar/                   Sidebar.tsx, ThemeSwitch.tsx and their CSS (PageTree: stage 4)
    tabs/                      TabStrip.tsx, tabs.ts (reducer), TabStrip.module.css
    view/                      ViewBar.tsx (back/forward, breadcrumb, save status, backlink
                               count, page menu), Breadcrumbs.tsx, SaveStatus.tsx,
                               page-menu.ts, View.module.css
    peek/                      SidePeek.tsx, SidePeek.module.css
    notices/                   Notices.tsx, Notices.module.css (draws services/notices.ts)
  page/                        one page as shown in a view
    PageView.tsx, PageView.module.css
    IconPicker.tsx, IconPicker.module.css
    GoneView.tsx, GoneView.module.css (page in the trash or deleted, in its tab)
    reveal.ts
    (PageHeader and Backlinks split out of PageView in stage 5)
  dialogs/                     each dialog with its own store
    search/                    SearchDialog.tsx, search.ts, SearchDialog.module.css
    page-picker/               PagePicker.tsx, picker.ts
    trash/                     TrashDialog.tsx, TrashDialog.module.css
    paste-report/              PasteReport.tsx
  editor/
    PageEditor.tsx, PageEditor.module.css, schema.ts, menus.tsx, block-commands.ts,
    page-containment.ts
    saving/                    change-tracker, save-queue, save-status, flush-registry,
                               open-editors, patches
    clipboard/                 clipboard, paste, table-paste, fragment-insert, media-insert
    selection/                 selection-controller, block-selection
  blocks/                      unchanged, except Popover moves to ui/popover
    database/  media/  mention/  page/  fallback/
```

### 2.3 Rules

Imports point one way:

```
main.tsx → shell → page → dialogs, editor, blocks → services → ui, styles
```

- Nothing imports `shell/` except `main.tsx`, and only `shell/` imports `page/`.
- `editor/` and `blocks/` may call into `dialogs/` (the page picker and paste report are opened by promise from the editor), never into `page/` or `shell/`.
- `services/` imports no components. The one way into the editor it keeps is `editor/saving/` (page actions save and patch the open editors).
- `ui/` imports nothing from the app: it can be read, restyled and tested on its own.
- Each component owns its CSS module, or uses a shared one from `ui/`. No component borrows another component's module.
- One folder per feature once it has more than one file (component, store, styles).

`eslint.config.js` enforces the import rules (`rendererLayers`), like the package boundaries.

### 2.4 Moves

| From | To |
|---|---|
| `app/App.tsx` | `shell/App.tsx`; `SidePeek` → `shell/peek/`, `StatusBar` / `SaveText` → `shell/view/StatusBar.tsx`, `Notices` → `shell/notices/` |
| `app/App.module.css` | split along the components above |
| `app/Sidebar.*` | `shell/sidebar/` |
| `app/TabStrip.*`, `app/tabs.ts` | `shell/tabs/` |
| `app/PageView.*` | `page/` (the breadcrumb moves to `shell/view/` in stage 3) |
| `app/IconPicker.tsx`, `app/reveal.ts` | `page/`; the icon picker's rules move to `IconPicker.module.css` |
| `app/Menu.*` | `ui/menu/` |
| `blocks/database/Popover.tsx` | `ui/popover/`, with its rule from `Database.module.css` |
| `editor/islands.ts` | `ui/islands.ts` (the popover marks itself as an island) |
| `app/PagePicker.*`, `app/picker.ts` | `dialogs/page-picker/`; `PagePicker.module.css`, shared by four dialogs, → `ui/dialog/Dialog.module.css` (the trash row rule → `TrashDialog.module.css`) |
| `app/SearchDialog.*`, `app/search.ts` | `dialogs/search/` |
| `app/TrashDialog.tsx` | `dialogs/trash/` |
| `app/PasteReport.tsx` | `dialogs/paste-report/` |
| `app/bridge.ts`, `workspace.ts`, `targets.ts`, `navigation.ts`, `notices.ts`, `page-actions.ts` | `services/` |
| `app/global.css` | `styles/tokens.css`, `styles/base.css` |
| `editor/*` | `editor/saving/`, `editor/clipboard/`, `editor/selection/` as listed in 2.2 |

Files move with `git mv` so their history follows. Paths quoted elsewhere are updated in the same commit: unit tests importing `renderer/app/tabs` and `renderer/editor/*`, the project guide's "Known traps" (`app/bridge.ts`, `app/page-actions.ts`, `editor/patches.ts`, `editor/selection-controller.ts`, `editor/islands.ts`) and ARCHITECTURE.md (`editor/schema.ts`).

## 3. Stages

Each stage ends with `pnpm check` and all three test layers green, and with screenshots of the changed area in light and dark next to the same area in the prototype (section 4). Each stage is one or two commits.

### Stage 0: restructure (no visible change) — done

- Move files as in 2.4; split `App.tsx` and the shared dialog CSS without changing the rendered DOM.
- Add the import rules of 2.3 to ESLint.
- Done when: the app looks and behaves exactly as before; every test passes unchanged except for import paths.

### Stage 1: tokens and theme — done

- Replace the variables in `styles/tokens.css` with the prototype's set (`--bg-sidebar`, `--bg-hover`, `--bg-active`, `--bg-elevated`, `--shadow-pop`, `--scrim`, the six tag colours, `--radius`, `--ease`, …), light and dark. Rename uses of the old names (`--hover`, `--sidebar-bg`).
- Map BlockNote's and Mantine's colour variables to the tokens, so menus and the editor follow the theme.
- New main operation for the theme: payload `'light' | 'dark' | 'system'`, validated with zod, sets `nativeTheme.themeSource`, stored in `ui-state.json`, applied before the window is shown.
- Tests: unit test for the stored setting; E2E test that switching to dark changes `prefers-color-scheme` and the page background, and that the choice survives a restart.
- As built: the switch already sits at the foot of the sidebar (the prototype's place), with the first three icons (sun, moon, monitor); `--bg-subtle` is the prototype's lighter value, so the tab row and status bar are a shade lighter until stage 3 restyles them. Playwright pins `prefers-color-scheme` to light, so the theme test launches with `realColorScheme: true`.

### Stage 2: building blocks — done

- `Icon` with the prototype's symbols; `IconButton`, `Button`, `Kbd`.
- `Dialog` (scrim, centred panel, focus trap, Escape, focus returned on close) used by all four dialogs.
- Restyle `Menu`, `Popover` and toasts to the prototype (`--shadow-pop`, radius, separators, labels).
- Replace emoji and characters used as icons (🔍, 🗑, ←, →, ×, ⤢) with `Icon`.
- As built: `icons.tsx` is generated from the prototype's `<symbol>` elements. `Dialog` owns Escape (an input inside that takes Escape first calls `preventDefault`), the scrim click and the focus; the search and page picker no longer handle Escape themselves. Menu items can carry an icon and a separator, and arrow keys move between them. Toasts are dark in both themes, as in the prototype. Characters that stay until their stage: page emoji (they are content), sort arrows (↑ ↓) and media symbols (📎 ↻ ▶) in stage 8. New E2E test `ui.spec.ts` covers the focus trap, focus return, scrim click and menu keys.

### Stage 3: shell layout — done

- Tab strip on top, in the sidebar's "chrome" colour; the active tab takes the page colour and flows into the view bar (prototype "Tab strip"). Thin separators, close button on hover, peek badge on a tab whose view has a side peek.
- View bar per view: back/forward, breadcrumb (moved out of the page), save status, backlink count that scrolls to "Linked from", page ⋯ menu.
- Remove the bottom status bar. `worker-status` and the save-status test hooks move to the view bar.
- Gone page (trash / deleted) drawn as the prototype's `gone-view`.
- As built: the side peek sits beside the main column at full height, with its own 44 px bar level with the view bar (stage 6 makes it push the page). The breadcrumb ends with the page itself; a page in the trash reads "Trash / title", struck through. The save status shows nothing before the first change. The page menu offers Open in new tab, Copy link, Duplicate, Move to… and Move to trash. `worker-status` stays as a visually hidden live region once the workspace is open; before that, the startup message sits in the middle of the window. Tests that looked for the breadcrumb inside the page now find it in the view bar; new E2E test `shell.spec.ts`.

### Stage 4: sidebar — done

- Workspace header with name and the collapse button. The workspace menu stays hidden until P8.
- Collapse and reopen with Ctrl+\ and the buttons; while closed, hovering the left edge shows the sidebar floating; state kept per device (localStorage, like expansion).
- Search and New page at the top; tree rows with the prototype's spacing, hover actions and open/close animation; trash with a count; theme switch in the footer.
- As built: the header shows the app's name (the workspace has none until P8) and no menu. The open/closed state is `mynote-sidebar-open` in localStorage (`shell/sidebar/useSidebar.ts`); a closed sidebar is `inert`, so Tab skips it. The floating sidebar stays while a menu or dialog opened from it is up, and its header button pins it open. Expanding animates the subpages in; collapsing removes them at once, because tests read the tree straight after a click. Import and Back up now wait for P8 and P9. Rows carry `data-testid="sidebar-row"` for the test helpers; new E2E test `sidebar.spec.ts`.

### Stage 5: page — done

- Page header: 64 px icon, hover row with Add icon, large title, optional meta line (created / edited, from `created_at` / `updated_at`; needs a field in the page payload).
- Record properties as the prototype's two-column grid.
- "Linked from" as a collapsible section.
- Content width 760 px; full width for pages that hold a wide database.
- As built: `blocks.loadTree` answers `createdAt` and `editedAt` (the page row and its own content; a page inside does not count, a deletion does not move it). The meta line hides Edited until it is a minute after Created, and moves it to now when the save queue for that editor reports Saved (`useSavedAt`). Add icon is the only hover hint: there are no covers or descriptions. The column is 760 px with BlockNote's 54 px inline padding, 1080 px when the page contains a database (a `:has()` rule, so it widens as soon as one is inserted); the side peek uses its full width. Container queries for narrow views were left out: containment on the scroller would change where BlockNote's menus are positioned. "Linked from" starts open; the view bar's count opens it before scrolling. New E2E test `page.spec.ts`; `pages.spec.ts` folds and reopens "Linked from".

### Stage 6: side peek — done

- Icon bar: close, open as full page, save status for the peek, ⋯ menu.
- The page makes room instead of being covered; the separator is focusable and resizable with the keyboard; double-click resets the width.
- As built: the peek has been a flex sibling of the main column since stage 3, so the page already makes room; it now uses `--shadow-peek` instead of a border. The bar's status is the peek editor's own (`peek-save-status`); the main view's bar keeps the combined status, which the test helper `waitForSaved` relies on. The separator is `role="separator"` with `aria-valuenow`; arrows move it 16 px (64 with Shift), Home / End go to 280 / 1600 px, Enter or a double-click goes back to 520 px, and a badge shows the width while dragging. Esc does not close the peek: the editor and block selection use it. New E2E test `peek.spec.ts`.

### Stage 7: dialogs — done

- Search: results grouped into Pages and Blocks, footer with key hints (↑↓, Enter, Shift+Enter, Ctrl+Enter), prototype empty state.
- Trash, page picker and paste report on the shared `Dialog`.
- As built: `ui/dialog/Dialog.module.css` holds the shared parts: the search field (icon and a borderless 16 px input), group labels, result rows (icon, title, where it is, an Enter hint on the selected row), key hints and a plain line for notes. Search lists pages first and then blocks, each in the store's order, under "Pages" and "Blocks"; with nothing typed it lists pages under "Pages" (there is no recent-pages history yet). The empty state names the query. The picker uses the same field and rows, with 🏠 for the top level. Trash rows show Restore and Delete on hover or focus and "Deleted 2 days ago"; `relativeTime` moved to `ui/when.ts` so dialogs can use it. The four dialogs were already on `Dialog` since stage 2. `search.spec.ts` checks the group labels and the empty state.

### Stage 8: database and media — done

- Database block header, view tabs, toolbar, filter chips, table and list rows, group heads and tag colours as in the prototype.
- Media blocks, link menu and file cards checked against the tokens in both themes.
- As built: option chips take `--c-<colour>-bg` / `-tx`; MyNote has nine option colours and the prototype six, so `tokens.css` adds brown, orange, yellow and pink in both themes. Status options are round pills with a dot. The view's filters show as chips under the tabs ("Status is not Done", with a remove button); clicking a chip does nothing yet, the Filter panel edits them. Table headers show the type's icon (`property-icons.ts`, shared with the record properties), the row's Open button is the prototype's chip (bordered, with the peek icon), checkboxes use the accent colour, and + buttons use the plus icon. The last characters used as icons are gone: sort and order arrows, 📎, ↻ and ▶ are `Icon`s; `icons.tsx` gains four MyNote-only symbols (`arrow-up`, `arrow-down`, `file`, `play`). The video's play button turns accent-coloured on hover instead of red. `databases.spec.ts` checks the filter chip.

### Stage 9: motion and final pass — done

- The prototype's animations (page in, tab in/out, peek, sidebar float) behind `prefers-reduced-motion`.
- Full visual pass in a visible window, light and dark, small and large windows; Vietnamese text in every surface.
- Update ARCHITECTURE.md §9 (shell layout, theme) and its changelog; tick the stages in PLAN.md.
- As built: page in (`.content`, 360 ms), tab in (only tabs opened after start; restored tabs appear at once), side peek in, breadcrumb fade (the view bar keys it by page) and filter chip pop join the overlay animations from earlier stages. Closing animations (tab out, row out, menu and dialog out) were left out: they need the element kept after React removes it, for little gain. One `prefers-reduced-motion` rule in `styles/base.css` covers everything, BlockNote and Mantine included. The final pass used screenshots of hidden windows at 1600×1000 and 900×640 in both themes with Vietnamese text, not a visible window, so nothing opens on the desktop during the check. It found one real problem: in a 900 px window a 520 px side peek left the page about 190 px wide. The peek is now capped so the page keeps at least 420 px, or half the view in small windows (the stored width is unchanged), and windows narrower than 1000 px get a 30 px title and a smaller icon.

## 4. Checking against the design

- `pnpm shots` (new, not in CI): builds, opens the app with a seeded workspace like the prototype's sample data, and writes screenshots of each surface in light and dark to `.tmp/shots/`. The same script opens `design/ui-prototype.html` and captures the matching states, so each pair can be compared side by side.
- No pixel-diff tests in CI: fonts and DPI differ between machines, and BlockNote's own DOM is not in the prototype.

## 5. Risks

| Risk | Mitigation |
|---|---|
| E2E tests depend on today's layout (`history-back`, `worker-status`, `side-peek`, accessible names) | Keep the hooks; move them with the element in the same commit; run the full E2E suite every stage. |
| BlockNote's DOM must not be restyled through attributes (the project guide's trap) | Style it only through CSS variables and selectors in `PageEditor.module.css`; never change its attributes or classes. |
| Theme flash at start | `themeSource` is set in the main process before the window is shown. |
| Wide renames hide behaviour changes | Stage 0 is moves only; later stages do not move files. |
| Dark mode never checked in a visible window (open item in P5, P6, P7) | Covered by the screenshots of every stage and the final pass in stage 9. |
