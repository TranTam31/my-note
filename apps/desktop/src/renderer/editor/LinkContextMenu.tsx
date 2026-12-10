// Right-click on a web link in text (PLAN.md P12.1): the same link menu as mentions and
// bookmarks (open in the browser, Open link as ▸ a browser profile, Copy link). Editing and
// removing a plain link stay with BlockNote's link toolbar. In the desktop app the right-click is
// left to Chromium, so that its spelling suggestions reach the menu (PLAN.md P13.6): the link is
// noted and the text menu opens it (shell/text-menu/TextMenu.tsx).
import { parseWebUrl } from '@mynote/model';
import { useEffect, useState, type RefObject } from 'react';
import { LinkActionsMenu } from '../blocks/media/LinkActions';
import { noteContextLink, textMenusAvailable } from '../services/text-menu';
import { inIsland } from '../ui/islands';

export function LinkContextMenu({ containerRef }: { containerRef: RefObject<HTMLElement | null> }) {
  const [menu, setMenu] = useState<{ x: number; y: number; url: string } | null>(null);
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || inIsland(event.target)) return;
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest<HTMLAnchorElement>('.bn-inline-content a[href]');
      if (!link || !container.contains(link)) return;
      const url = parseWebUrl(link.getAttribute('href') ?? '');
      if (!url) return;
      if (textMenusAvailable()) {
        noteContextLink(url.href);
        return;
      }
      event.preventDefault();
      setMenu({ x: event.clientX, y: event.clientY, url: url.href });
    };
    container.addEventListener('contextmenu', onContextMenu);
    return () => container.removeEventListener('contextmenu', onContextMenu);
  }, [containerRef]);
  return menu ? <LinkActionsMenu at={menu} url={menu.url} onClose={() => setMenu(null)} /> : null;
}
