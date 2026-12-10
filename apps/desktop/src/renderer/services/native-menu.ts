// A menu drawn by the system (`menu.popup`), for places where an HTML menu would be covered by a web
// tab's page (PLAN.md P12.2). It takes the same items as `MenuPopup`; icons and submenus are left
// out, and a profile's picture or colour is kept.
import type { NativeMenuItem } from '../../shared/bridge';
import { request } from './bridge';
import type { MenuItem } from '../ui/menu/Menu';

/** Shows `items` below `anchor` and runs the one chosen. */
export async function popupNativeMenu(anchor: Element, items: readonly MenuItem[]): Promise<void> {
  const rect = anchor.getBoundingClientRect();
  const shown = items.map((item, index): NativeMenuItem => ({
    id: String(index),
    label: item.label,
    ...(item.disabled ? { disabled: true } : {}),
    ...(item.separated ? { separated: true } : {}),
    ...(item.heading ? { heading: item.heading } : {}),
    ...(item.avatar?.picture ? { picture: item.avatar.picture } : {}),
    ...(item.avatar ? { color: item.avatar.color } : {}),
  }));
  anchor.setAttribute('aria-expanded', 'true');
  try {
    const result = await request('menu.popup', {
      x: Math.max(0, rect.left),
      y: Math.max(0, rect.bottom + 2),
      items: shown,
    });
    if (!result.ok || result.value === null) return;
    const chosen = items[Number(result.value)];
    if (chosen && !chosen.disabled) chosen.run();
  } finally {
    anchor.removeAttribute('aria-expanded');
  }
}
