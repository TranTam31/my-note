# MyNote — Manual Windows checklist

The release checks that automated tests cannot make (PLAN.md P10.1, ARCHITECTURE.md §3.6 and §12.1). Automated tests drive hidden windows and synthetic clipboard events, which never count as evidence for real input methods, the system clipboard, mouse drags, the installer or how the app looks.

Run it on the installed app (`pnpm package:win`, then the installer in `apps/desktop/release`) with a **copy** of real notes, never the only copy. Tick each item, and record anything that fails in the table at the end with the date and the Windows version. A failure becomes a task in PLAN.md.

## 1. Installer and links (P10.4)

- [ ] The installer runs without administrator rights, offers the install folder, and adds MyNote to the Start menu. (SmartScreen warns while the installer is unsigned: More info → Run anyway.)
- [ ] The install folder holds `THIRD-PARTY-NOTICES.txt`, `LICENSE.electron.txt` and `LICENSES.chromium.html`.
- [ ] First start opens a new workspace in `%APPDATA%\MyNote\workspace` with one starter page.
- [ ] Quit, start again from the Start menu: the same pages, tabs and scroll positions come back.
- [ ] Installing again over the installed version (or a newer build) keeps the notes.
- [ ] Uninstalling removes the program and keeps `%APPDATA%\MyNote`.
- [ ] **Deep links from outside the app.** Copy a block link in MyNote (block menu → Copy link), then open it from Win+R, from a browser address bar and from a link in another app (an email draft or a Word document):
  - [ ] with MyNote running: the window comes forward and the block is revealed;
  - [ ] with MyNote closed: it starts and reveals the block;
  - [ ] with the password lock on and locked: the password screen shows, and the block is revealed after unlocking;
  - [ ] a link to a deleted block says so instead of failing silently.

## 2. Clipboard from other apps (A17)

- [ ] **Notion.** In a development build (`pnpm dev`), type `/capture` in a page, then copy blocks in Notion (Ctrl+C) and paste in MyNote (Ctrl+V). The sample lands in `<profile>/clipboard-samples/`. Record which formats arrived and whether the event was trusted. Check headings, lists, to-dos, a toggle with children, a table, a page mention, colours, and an image (a placeholder with a "missing file" note). Repeat in the installed app: the same result, no sample written.
- [ ] **Excel.** Copy a range (with an empty cell and a cell with a line break) and paste into an empty line (a table arrives) and into a table cell range (the cells fill).
- [ ] **Word.** Copy formatted text (bold, italic, a heading, a bullet list, a link) and a picture. Text arrives with its formatting; a picture copied alone arrives as an image stored in the workspace.
- [ ] **Browser.** Copy part of a web page (text with links and an image) and a screenshot (Win+Shift+S). The screenshot is stored once, even if pasted twice.
- [ ] **Out of MyNote.** Copy blocks from MyNote and paste into Notepad (plain text), Word (formatted) and another MyNote page (exact copy with new IDs).

## 3. Vietnamese typing (A14)

With Unikey (or the Windows Vietnamese keyboard), in **Telex** and then **VNI**:

- [ ] Type a paragraph with every tone mark and `đ`, including tones typed after the vowel (`tieengs` → `tiếng`) and corrections (`aa` `s` then backspace).
- [ ] Undo and redo after typing: whole words come back, no stray letters.
- [ ] Enter in the middle of a word being composed, Backspace across a composed word, `/` right after a composed word (the slash menu opens; nothing is lost).
- [ ] The same in a page title, a table cell, a database cell, the image caption, the search dialog (results update while typing) and the password field.
- [ ] Search finds `tiếng việt` when typing `tieng viet` and the reverse.

## 4. Mouse (A15)

- [ ] Drag one block, and then several selected blocks, into a toggle, out of it and between pages in the sidebar. The drop line shows where they land; one Ctrl+Z puts everything back.
- [ ] Drag near the top and bottom edges of a long page: the view scrolls.
- [ ] Dropping a page block inside itself (or into its own subpage) is refused.
- [ ] Drag pages in the sidebar to reorder and nest them.
- [ ] Drag files and images from Explorer onto a block: they are inserted after it and stored.
- [ ] Resize the side peek, table columns and images.

## 5. Password lock (A19, the parts tests simulate)

- [ ] Turn the lock on with a real workspace (thousands of blocks, some large images): the progress bar moves, and afterwards `mynote.sqlite` cannot be opened by DB Browser for SQLite.
- [ ] **Sleep.** Put the computer to sleep (Start → Power → Sleep) and wake it: MyNote shows the password screen; what was typed just before is there after unlocking.
- [ ] **Windows+L**, then sign back in: the same.
- [ ] **Idle.** With a 1-minute idle time, leave the computer untouched: it locks. Keep working in another app for two minutes: it stays unlocked (idle is the whole computer's).
- [ ] Unlock with the recovery key and set a new password; the old password no longer works.
- [ ] Turn the lock off: the pages are unchanged and the database opens in DB Browser again.

## 6. Visible-window pass

Light and dark theme (Settings → Appearance, and the Windows setting with "System"), at 100 % and 150 % display scaling:

- [ ] Sidebar: expanding, the hover actions, the closed state (Ctrl+\\), the workspace menu.
- [ ] Block selection, the block handle menu, the slash menu, Turn into and the link menu, including near the right and bottom edges of the window.
- [ ] Tabs, the side peek and its resizer, back and forward, the breadcrumb.
- [ ] Databases: table and list layouts, cell editors, filter and sort popovers near the window edge, dark-mode colours of options.
- [ ] Media: a very large image, a tall screenshot, files, bookmarks, the caption popover.
- [ ] Search dialog, the trash, import reports, Settings, the password screen and the recovery-key steps.
- [ ] Nothing is cut off at the minimum window size (640 × 480).
- [ ] The title bar (P13.1): dragging the gap after the tabs and the sidebar's head moves the window; a double-click maximizes and restores it; a right-click there opens the system menu; hovering maximize shows Windows 11's snap layouts; tabs, +, the sidebar buttons and the workspace menu still click, and tabs still reorder by dragging; the window buttons take the theme's colours and change with it; a dialog's scrim and a tab's menu over the row take clicks.
- [ ] The window comes back at the size, place and maximized state it had, and on the main screen when its screen is unplugged.
- [ ] Zoom (P13.3) with a real mouse wheel and keyboard: Ctrl+scroll over a note page steps once per notch and does nothing over the sidebar; Ctrl+= / Ctrl+− / Ctrl+0 on the number row and the keypad; the indicator opens and folds; at 150 % and 67 % text, the caret, selections, the slash menu, the formatting toolbar, the block handle and its menu, block drag, a table, a database view's menus and an image's resize bar all line up. In a web tab, Ctrl+scroll in the page zooms it, and another page of the same site opens at the same level.
- [ ] Pinch zoom (P13.4) on a real precision touchpad: a pinch over a note page magnifies it around the fingers without reflowing the text, up to 300 %, while the sidebar, the tab row and the bar stay as they are; two fingers then move the magnified view before scrolling the page; Ctrl+scroll with two fingers and the Ctrl key still steps the page zoom; Ctrl+0 or pinching back ends it. Magnified, clicks, selections, the slash menu, the block handle, a box selection, block drag and a code block's language picker line up. In a web tab, a pinch magnifies the page the same way and the address bar keeps its size.
- [ ] Full screen in a web tab: a video's full screen button fills the whole screen with the video (no tab row, no bar, no Windows taskbar); Escape and the video's own button put the window and the page back as they were, maximized or not; Ctrl+Tab to another tab while in full screen leaves it too.
- [ ] Find in page (P13.5): Ctrl+F on a long note page and in a web tab; the bar sits in the top-right corner of the page (under the address bar in a web tab, which moves down); matches are yellow and the current one orange in both themes and under zoom; Enter, Shift+Enter, F3, Ctrl+G and the arrows step and wrap; Vietnamese text typed with Unikey (Telex) finds accented and unaccented words as expected; a match inside a closed toggle opens it; Escape leaves the match selected.
- [ ] Find and search toggles (P13.5b): in Ctrl+F and Ctrl+K, "Aa", "ab" and "ă" read clearly and show when on in both themes; Alt+C, Alt+W and Alt+A work while typing Vietnamese with Unikey (Telex) and do not type a letter; "thê" finds thế and thề, "con" with "ă" on finds only con; in a web tab "ab" and "ă" are disabled with their tooltip.
- [ ] Spellcheck (P13.6), on a visible window: a misspelt English word and a misspelt Vietnamese syllable typed with Unikey (Telex) get a red wavy underline a moment after the word ends; nothing is underlined in a code block, inline code, an equation's source, the search box or the address bar; turning Spellcheck off in Settings removes the underlines, and on brings them back; Add to dictionary removes the underline at once; the right-click menu sits under the pointer at 150 % zoom and near the window's edges; a language Windows lacks (Settings › Spellcheck › Add a language) shows "Not installed in Windows" and nothing is downloaded (no `.bdic` file appears in the profile's `Dictionaries` folder).

## 7. The real web (P6)

- [ ] Paste a real YouTube link: the preview shows the title and thumbnail; Play opens the player, which YouTube accepts.
- [ ] Paste links to a few real sites, Vietnamese news sites included: titles show without broken characters.
- [ ] Turn the network off (aeroplane mode): pages, images, previews already stored and search all work; pasting a new link pastes it as a plain link.

## 8. Performance on real data (P10.2)

- [ ] Cold start of the installed app to an editable page, timed with a stopwatch: under 2 s.
- [ ] Type in the middle of a 10,000-block page (`pnpm bench:e2e` builds one; or a long real page) in the visible window: no visible delay.
- [ ] Open the longest real page from the sidebar; note how long until text shows.
- [ ] Note the size of `mynote.sqlite` and the share taken by the search index (Settings has no view of it yet: compare the file size with the block text size reported by `pnpm bench`).

## 9. Data safety

- [ ] Type, wait for Saved, then end MyNote in Task Manager (End task on the process tree): everything is there after starting again.
- [ ] Type and close the window at once: nothing is lost.
- [ ] Back up, then restore into a new folder and switch to it: every page, image and link is there.

## Results

| Item | Date | Windows version | Result | Notes |
|---|---|---|---|---|
| | | | | |
