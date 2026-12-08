// Parts of a page that handle their own keyboard, mouse and clipboard input inside the editor:
// a database view's cells, menus and inputs. Block selection and MyNote's clipboard handlers
// leave events from inside them alone, and BlockNote does too (the block is not selectable).
export const ISLAND_ATTRIBUTE = 'data-mynote-island';

export function inIsland(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${ISLAND_ATTRIBUTE}]`) !== null;
}
