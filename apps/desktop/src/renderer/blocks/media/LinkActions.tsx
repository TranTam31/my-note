// What every web link offers (PLAN.md P12.1, P12.2): the right-click menu (open in a web tab or
// the browser, Open link as ▸ a browser profile, Copy link, plus what the kind of link adds) and
// the Copy link button that shows "Copied" for a moment. Mentions, bookmarks, embeds and links in
// text use it.
import { useEffect, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import type { BrowserChoice } from '../../../shared/bridge';
import { copyLink, loadBrowsers, openLink, openLinkIn } from '../../services/links';
import { nav } from '../../services/navigation';
import { Icon } from '../../ui/icon/Icon';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import styles from './media.module.css';

/** How long "Copied" stays after Copy link. */
export const COPIED_MS = 1400;

/** Each browser profile, then the browser's private window (Open link as ▸). */
export function browserProfileItems(url: string, browsers: readonly BrowserChoice[]): MenuItem[] {
  return browsers.flatMap((browser, index) => [
    ...browser.profiles.map((profile, profileIndex): MenuItem => ({
      label: profile.name,
      avatar: { color: profile.color, ...(profile.picture ? { picture: profile.picture } : {}) },
      run: () => openLinkIn(profile.token, url),
      testId: 'link-actions-profile',
      ...(profileIndex === 0 && browsers.length > 1 ? { heading: browser.name } : {}),
      ...(profileIndex === 0 && index > 0 ? { separated: true } : {}),
    })),
    {
      label:
        browsers.length > 1 ? `${browser.name}: ${browser.private.label}` : browser.private.label,
      icon: 'eye-off',
      run: () => openLinkIn(browser.private.token, url),
      testId: 'link-actions-private',
      ...(browsers.length === 1 ? { separated: true } : {}),
    },
  ]);
}

/** The items for a link: open, open as each browser profile, copy, then `extra`. */
export function linkMenuItems(
  url: string,
  browsers: readonly BrowserChoice[],
  extra: readonly MenuItem[] = [],
): MenuItem[] {
  const profiles = browserProfileItems(url, browsers);
  const items: MenuItem[] = [
    {
      label: 'Open in web tab',
      icon: 'globe',
      hint: 'Click',
      run: () => nav.openWeb(url, true),
      testId: 'link-actions-web-tab',
    },
    {
      label: 'Open in browser',
      icon: 'external',
      hint: 'Ctrl+click',
      run: () => openLink(url),
      testId: 'link-actions-open',
    },
  ];
  if (profiles.length > 0) {
    items.push({
      label: 'Open link as',
      icon: 'user',
      run: () => {},
      submenu: profiles,
      testId: 'link-actions-open-as',
    });
  }
  items.push({
    label: 'Copy link',
    icon: 'copy',
    run: () => void copyLink(url),
    testId: 'link-actions-copy',
  });
  extra.forEach((item, index) => items.push(index === 0 ? { ...item, separated: true } : item));
  return items;
}

/** The link menu at a point, portaled to the page; browsers are read when it opens. */
export function LinkActionsMenu({
  at,
  url,
  before = [],
  extra,
  onClose,
}: {
  at: { x: number; y: number };
  url: string;
  /** Items above the link's own (spelling suggestions, PLAN.md P13.6). */
  before?: readonly MenuItem[];
  extra?: readonly MenuItem[];
  onClose(): void;
}) {
  const [browsers, setBrowsers] = useState<BrowserChoice[]>([]);
  useEffect(() => {
    let live = true;
    void loadBrowsers().then((found) => {
      if (live) setBrowsers(found);
    });
    return () => {
      live = false;
    };
  }, [url]);
  // Portaled, so React would still pass its events to the link that opened it: stop them here.
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  return createPortal(
    <div
      className={styles.menuHost}
      onClick={stop}
      onMouseDown={stop}
      onMouseEnter={stop}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <MenuPopup
        at={at}
        items={withBefore(before, linkMenuItems(url, browsers, extra))}
        onClose={onClose}
        testId="link-actions"
      />
    </div>,
    document.body,
  );
}

/** `before`, then `items` below a separator. */
function withBefore(before: readonly MenuItem[], items: MenuItem[]): MenuItem[] {
  if (before.length === 0) return items;
  const [first, ...rest] = items;
  return first ? [...before, { ...first, separated: true }, ...rest] : [...before];
}

/** Copy link, then "Copied" for a moment. */
export function CopyLinkButton({ url, className }: { url: string; className: string | undefined }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={`${className ?? ''} ${copied ? styles.copied : ''}`}
      title="Copy link"
      data-testid="copy-link"
      data-copied={copied || undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        void copyLink(url).then((ok) => setCopied(ok));
      }}
    >
      <Icon name={copied ? 'tick' : 'copy'} size={13} />
      {copied ? 'Copied' : 'Copy link'}
    </button>
  );
}
