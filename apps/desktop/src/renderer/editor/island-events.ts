// Inputs inside a selectable block (an image's caption, its resize bar: PLAN.md P11.9). ProseMirror
// handles keys, mouse presses and clipboard events from anywhere inside a selectable block, so a
// press on the caption input would select the image and a typed letter would replace it. Events
// from inside an input island (`data-mynote-island`) skip ProseMirror's own handling and its
// plugins' key handlers, while still reaching React. Blocks that are not selectable (database
// views) are already left alone by BlockNote; this covers islands in the others.
import { createExtension } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';
import { inIsland } from '../ui/islands';

const EVENTS = [
  'keydown',
  'keypress',
  'keyup',
  'beforeinput',
  'input',
  'compositionstart',
  'compositionupdate',
  'compositionend',
  'mousedown',
  'touchstart',
  'contextmenu',
  'copy',
  'cut',
  'paste',
  'dragstart',
  'drop',
] as const;

const leaveIslandsAlone = Object.fromEntries(
  EVENTS.map((name) => [name, (_view: unknown, event: Event) => inIsland(event.target)]),
);

export const islandEventsExtension = createExtension({
  key: 'mynoteIslandEvents',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteIslandEvents'),
      props: { handleDOMEvents: leaveIslandsAlone },
    }),
  ],
});
