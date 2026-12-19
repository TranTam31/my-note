// The ⋯ menu of a Journal tab (§14.3), in place of a page's: the Journal is not a page, so it has
// no page operations, but its links, its topics and the zoom have a home here.
import { turnLinksIntoMentions } from '../../dialogs/link-mentions/LinkMentions';
import { editorFor } from '../../editor/saving/open-editors';
import { notify } from '../../services/notices';
import { shortcutHint } from '../../services/shortcuts';
import { getPageZoom, zoomPages } from '../../services/zoom';
import { zoomPercent } from '../../../shared/zoom';
import type { MenuItem } from '../../ui/menu/Menu';

/** The week the weeks view on screen shows: its block's ID, or null. */
function shownWeekId(): string | null {
  for (const section of document.querySelectorAll<HTMLElement>(
    '[data-testid="main-view"] [data-testid="journal-week"]',
  )) {
    // Tabs kept mounted while hidden draw nothing.
    if (section.getClientRects().length > 0) return section.dataset.weekId ?? null;
  }
  return null;
}

export function journalMenuItems(
  journalId: string,
  options: { weeks: boolean; onManageTopics(): void },
): MenuItem[] {
  return [
    {
      // Links whose text is their address become web mentions (PLAN.md P11.11), in the week shown,
      // as one undo step.
      label: 'Turn links into mentions in this week',
      icon: 'link',
      testId: 'journal-mention-week',
      disabled: !options.weeks,
      run: () => {
        const weekId = shownWeekId();
        const editor = weekId ? editorFor(weekId) : undefined;
        if (editor) void editor.mentionLinks();
        else notify({ message: 'Write in this week first: it has no links yet.' });
      },
    },
    {
      // Every week at once, through the worker, with a backup offered first.
      label: 'Turn links into mentions in the Journal…',
      icon: 'link',
      testId: 'journal-mention-all',
      run: () => void turnLinksIntoMentions({ journalId }),
    },
    {
      label: 'Manage topics…',
      icon: 'hash',
      separated: true,
      testId: 'journal-menu-topics',
      run: options.onManageTopics,
    },
    // The zoom of note pages (PLAN.md P13.3) covers the Journal; the bar's indicator has the same.
    {
      label: 'Zoom in',
      icon: 'plus',
      hint: shortcutHint('zoomIn'),
      separated: true,
      run: () => zoomPages('in'),
    },
    {
      label: 'Zoom out',
      icon: 'minus',
      hint: shortcutHint('zoomOut'),
      run: () => zoomPages('out'),
    },
    {
      label: `Reset zoom (${zoomPercent(getPageZoom())} %)`,
      icon: 'search',
      hint: shortcutHint('zoomReset'),
      disabled: getPageZoom() === 1,
      run: () => zoomPages('reset'),
    },
  ];
}
