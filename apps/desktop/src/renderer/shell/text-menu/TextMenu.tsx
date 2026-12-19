// The right-click menu on text (PLAN.md P13.6): spelling suggestions, Add to dictionary, then
// Cut, Copy, Paste, Paste as plain text and Select all; a web link's own menu (P12.1) with the
// spelling items above it. Opened from the main process (services/text-menu.ts).
import { useEffect } from 'react';
import { LinkActionsMenu } from '../../blocks/media/LinkActions';
import { openSettings } from '../../dialogs/settings/settings';
import {
  closeTextMenu,
  listenToTextMenus,
  runTextMenuEntry,
  useTextMenu,
} from '../../services/text-menu';
import { canOfferCollect, collectSelection } from '../../services/collect';
import { shortcutHint } from '../../services/shortcuts';
import { translateSelection } from '../../services/translation';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import {
  EDIT_LABELS,
  textMenuEntries,
  type TextMenuEntry,
} from '../../ui/text-menu/text-menu-items';

function menuItem(entry: TextMenuEntry, first: boolean): MenuItem | null {
  const run = () => runTextMenuEntry(entry);
  switch (entry.kind) {
    case 'suggestion':
      return { label: entry.word, run, testId: 'text-menu-suggestion' };
    case 'no-suggestions':
      return { label: 'No suggestions', run, disabled: true, testId: 'text-menu-no-suggestions' };
    case 'add-word':
      return { label: 'Add to dictionary', icon: 'plus', run, testId: 'text-menu-add-word' };
    case 'edit':
      return {
        ...EDIT_LABELS[entry.command],
        run,
        disabled: !entry.enabled,
        // A line between the spelling items and the editing commands.
        separated: entry.command === 'cut' && !first,
        testId: `text-menu-${entry.command}`,
      };
    case 'translate':
      return {
        label: 'Translate',
        icon: 'translate',
        hint: shortcutHint('translate'),
        separated: true,
        testId: 'text-menu-translate',
        run: () => {
          closeTextMenu();
          void translateSelection().then((shown) => {
            if (shown === 'off') openSettings('translation');
          });
        },
      };
    case 'collect':
      return {
        label: 'Collect',
        icon: 'collect',
        hint: shortcutHint('collect'),
        testId: 'text-menu-collect',
        run: () => {
          closeTextMenu();
          void collectSelection();
        },
      };
    case 'link':
      return null;
  }
}

export function TextMenu() {
  useEffect(() => listenToTextMenus(), []);
  const menu = useTextMenu();
  if (!menu) return null;
  const entries = textMenuEntries(menu.context, { collect: canOfferCollect() });
  const items = entries.flatMap((entry, index) => {
    const item = menuItem(entry, index === 0);
    return item ? [item] : [];
  });
  const link = entries.find((entry) => entry.kind === 'link');
  if (link) {
    return (
      <LinkActionsMenu
        key={menu.id}
        at={menu.at}
        url={link.url}
        before={items}
        onClose={closeTextMenu}
      />
    );
  }
  if (items.length === 0) return null;
  return (
    <MenuPopup
      key={menu.id}
      at={menu.at}
      items={items}
      onClose={closeTextMenu}
      testId="text-menu"
    />
  );
}
