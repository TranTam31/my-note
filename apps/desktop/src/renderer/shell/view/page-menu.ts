// The ⋯ menu of the page in the main view: the same page operations as the sidebar's menu, for
// the page that is open.
import { convertIntoJournal } from '../../dialogs/journal-convert/JournalConvert';
import { pickPage } from '../../dialogs/page-picker/picker';
import { request } from '../../services/bridge';
import { nav } from '../../services/navigation';
import { notify } from '../../services/notices';
import { editorFor } from '../../editor/saving/open-editors';
import { duplicatePage, movePage, setPageLocked, trashPage } from '../../services/page-actions';
import { requestPageTopics } from '../../services/topics';
import { getWorkspace, isStudy } from '../../services/workspace';
import { shortcutHint } from '../../services/shortcuts';
import { getPageZoom, zoomPages } from '../../services/zoom';
import { zoomPercent } from '../../../shared/zoom';
import type { MenuItem } from '../../ui/menu/Menu';

export function pageMenuItems(
  pageId: string,
  options: {
    onPageLayout?: () => void;
    role?: 'main' | 'peek';
    /** A page (not a database) offers Lock page or Unlock page (§6.3). */
    lock?: { locked: boolean } | undefined;
  } = {},
): MenuItem[] {
  const items: MenuItem[] = [
    {
      // A page's topics (§14.3): the picker opens under its title.
      label: 'Topics…',
      icon: 'hash',
      hint: 'Ctrl+Shift+D',
      testId: 'page-topics',
      run: () => requestPageTopics(pageId, options.role ?? 'main'),
    },
    { label: 'Open in new tab', icon: 'tab', run: () => nav.openPage(pageId, 'newTabFront') },
    {
      label: 'Copy link',
      icon: 'link',
      run: () =>
        void request('clipboard.copyBlockLink', { blockId: pageId }).then((result) =>
          notify(
            result.ok
              ? { message: 'Link copied.' }
              : { message: result.error.message, tone: 'error' },
          ),
        ),
    },
    // Read-only against accidents, as in Notion; the bar's Locked button unlocks it too (§6.3).
    ...(options.lock
      ? [
          {
            label: options.lock.locked ? 'Unlock page' : 'Lock page',
            icon: 'lock' as const,
            testId: 'page-lock',
            run: () => void setPageLocked(pageId, !options.lock!.locked),
          },
        ]
      : []),
    { label: 'Duplicate', icon: 'copy', run: () => void duplicatePage(pageId) },
    {
      // Links whose text is their address become web mentions (PLAN.md P11.11).
      label: 'Turn links into mentions',
      icon: 'link',
      run: () => {
        const editor = editorFor(pageId);
        if (editor) void editor.mentionLinks();
        else notify({ message: 'Open the page to turn its links into mentions.' });
      },
    },
    {
      // A Notion journal imported as pages becomes weeks and days (§14.3, PLAN.md P14.8).
      label: 'Convert into Journal…',
      icon: 'cal',
      testId: 'page-convert-journal',
      run: () => void convertIntoJournal(pageId),
    },
    {
      label: 'Move to…',
      icon: 'move',
      run: () =>
        void (async () => {
          const rootId = getWorkspace()?.rootId;
          const choice = await pickPage({
            title: 'Move to',
            exclude: new Set([pageId]),
            allowTopLevel: rootId !== undefined,
          });
          if (!choice) return;
          if (choice === 'top') {
            if (rootId) await movePage(pageId, rootId);
          } else {
            await movePage(pageId, choice.id);
          }
        })(),
    },
    // Width and alignment, the same in a tab and in the side peek (PLAN.md P13.8).
    ...(options.onPageLayout
      ? [
          {
            label: 'Page layout…',
            icon: 'expand' as const,
            separated: true,
            testId: 'page-layout-open',
            run: options.onPageLayout,
          },
        ]
      : []),
    // The zoom of note pages (PLAN.md P13.3); the bar's indicator has the same controls.
    {
      label: 'Zoom in',
      icon: 'plus',
      hint: shortcutHint('zoomIn'),
      separated: !options.onPageLayout,
      testId: 'page-zoom-in',
      run: () => zoomPages('in'),
    },
    {
      label: 'Zoom out',
      icon: 'minus',
      hint: shortcutHint('zoomOut'),
      testId: 'page-zoom-out',
      run: () => zoomPages('out'),
    },
    {
      label: `Reset zoom (${zoomPercent(getPageZoom())} %)`,
      icon: 'search',
      hint: shortcutHint('zoomReset'),
      disabled: getPageZoom() === 1,
      testId: 'page-zoom-reset',
      run: () => zoomPages('reset'),
    },
    {
      label: 'Move to trash',
      icon: 'trash',
      danger: true,
      separated: true,
      run: () => void trashPage(pageId),
    },
  ];
  // A locked page's content is not rewritten from here either (§6.3).
  const kept = options.lock?.locked ? items.filter((item) => !LOCK_REFUSED.has(item.label)) : items;
  // The English study page is never moved, duplicated, trashed or converted (§14.6).
  return isStudy(pageId) ? kept.filter((item) => !STUDY_REFUSED.has(item.label)) : kept;
}

const LOCK_REFUSED = new Set(['Turn links into mentions', 'Convert into Journal…']);

const STUDY_REFUSED = new Set(['Duplicate', 'Convert into Journal…', 'Move to…', 'Move to trash']);
