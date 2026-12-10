// The page a new web tab opens on (PLAN.md P12.3, design/web-tabs.html `start`): the address box,
// with the focus, and the saved sites. A tile opens its site in this tab; Ctrl+click or the middle
// button opens it in a web tab behind; ⋯ (or a right-click) edits, removes or opens it in a
// browser profile; tiles are dragged to reorder; Add site saves one by hand.
import { useState, type DragEvent, type MouseEvent } from 'react';
import type { SavedSite } from '../../../shared/bridge';
import { browserProfileItems } from '../../blocks/media/LinkActions';
import { copyLink, loadBrowsers, openLink } from '../../services/links';
import { nav } from '../../services/navigation';
import { savedSites, useSavedSites } from '../../services/saved-sites';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import { openSiteDialog } from './SiteDialog';
import { SiteIcon } from './SiteIcon';
import styles from './WebTab.module.css';

/** The drag's data type: a site's ID, never shown to other apps as text. */
const DRAG_TYPE = 'application/x-mynote-site';

export function StartPage({ onGo }: { onGo(text: string): void }) {
  const [text, setText] = useState('');
  const sites = useSavedSites();
  return (
    <div className={styles.start} data-testid="web-start-page">
      <div className={styles.startInner}>
        <h1 className={styles.startTitle}>
          <Icon name="globe" size={22} />
          Start page
        </h1>
        <label className={styles.bigAddress}>
          <Icon name="search" size={18} />
          <input
            autoFocus
            value={text}
            placeholder="Type an address or search the web"
            aria-label="Address or search"
            data-testid="web-start-input"
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
              event.preventDefault();
              onGo(text);
            }}
          />
        </label>
        <div className={styles.sitesHead}>Saved sites</div>
        <Sites sites={sites ?? []} onGo={onGo} />
        <p className={styles.startNote}>
          <Icon name="eye-off" size={15} />
          <span>
            Web tabs are private: cookies, sign-ins and history are forgotten when MyNote closes,
            and web tabs are not reopened next time. Saved sites stay. Use <b>Open in browser</b>{' '}
            for sites that need your account.
          </span>
        </p>
      </div>
    </div>
  );
}

function Sites({ sites, onGo }: { sites: readonly SavedSite[]; onGo(text: string): void }) {
  const [dragging, setDragging] = useState<string | null>(null);
  /** Where a dragged tile would land: before this site, or at the end (null). */
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const openMenu = async (site: SavedSite, at: { x: number; y: number }) => {
    const browsers = await loadBrowsers();
    const profiles = browserProfileItems(site.url, browsers);
    setMenu({
      ...at,
      items: [
        {
          label: 'Open in new web tab',
          icon: 'globe',
          hint: 'Ctrl+click',
          run: () => nav.openWeb(site.url, false),
          testId: 'site-open-new',
        },
        profiles.length > 0
          ? { label: 'Open in browser', icon: 'external', run: () => {}, submenu: profiles }
          : { label: 'Open in browser', icon: 'external', run: () => openLink(site.url) },
        {
          label: 'Copy link',
          icon: 'copy',
          run: () => void copyLink(site.url),
          testId: 'site-copy',
        },
        {
          label: 'Edit…',
          icon: 'edit',
          separated: true,
          run: () => openSiteDialog({ kind: 'edit', site }),
          testId: 'site-edit',
        },
        {
          label: 'Remove',
          icon: 'trash',
          danger: true,
          run: () => void savedSites.removeWithUndo(site),
          testId: 'site-remove-item',
        },
      ],
    });
  };

  const endDrag = () => {
    setDragging(null);
    setDropBefore(undefined);
  };
  /** The site a drop at this point of `site`'s tile lands before: it, or the one after it. */
  const landing = (event: DragEvent, index: number): string | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    return after ? (sites[index + 1]?.id ?? null) : sites[index]!.id;
  };

  return (
    <div className={styles.sites} data-testid="saved-sites" data-dragging={dragging ?? undefined}>
      {sites.map((site, index) => (
        <div
          key={site.id}
          className={styles.site}
          draggable
          data-testid="saved-site"
          data-site-id={site.id}
          data-url={site.url}
          data-drop={
            dragging && dragging !== site.id && dropBefore === site.id ? 'before' : undefined
          }
          data-dragged={dragging === site.id || undefined}
          onDragStart={(event) => {
            event.dataTransfer.setData(DRAG_TYPE, site.id);
            event.dataTransfer.effectAllowed = 'move';
            setDragging(site.id);
          }}
          onDragOver={(event) => {
            if (!dragging) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setDropBefore(landing(event, index));
          }}
          onDrop={(event) => {
            event.preventDefault();
            const id = event.dataTransfer.getData(DRAG_TYPE) || dragging;
            const before = landing(event, index);
            endDrag();
            if (id && id !== before) void savedSites.move(id, before);
          }}
          onDragEnd={endDrag}
          onContextMenu={(event) => {
            event.preventDefault();
            void openMenu(site, { x: event.clientX, y: event.clientY });
          }}
        >
          <button
            type="button"
            className={styles.siteOpen}
            title={site.url}
            data-testid="saved-site-open"
            onClick={(event: MouseEvent) => {
              if (event.ctrlKey || event.metaKey) nav.openWeb(site.url, false);
              else onGo(site.url);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) nav.openWeb(site.url, false);
            }}
          >
            <SiteIcon
              title={site.title}
              {...(site.iconAssetId ? { assetId: site.iconAssetId } : {})}
            />
            <span className={styles.siteName} data-testid="saved-site-name">
              {site.title}
            </span>
          </button>
          <IconButton
            icon="dots"
            label={`More for ${site.title}`}
            size="small"
            className={styles.siteMore}
            data-testid="saved-site-more"
            aria-haspopup="menu"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              void openMenu(site, { x: rect.left, y: rect.bottom + 4 });
            }}
          />
        </div>
      ))}
      <div
        className={styles.site}
        data-drop={dragging && dropBefore === null ? 'before' : undefined}
        onDragOver={(event) => {
          if (!dragging) return;
          event.preventDefault();
          setDropBefore(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          const id = event.dataTransfer.getData(DRAG_TYPE) || dragging;
          endDrag();
          if (id) void savedSites.move(id, null);
        }}
      >
        <button
          type="button"
          className={`${styles.siteOpen} ${styles.siteAdd}`}
          data-testid="saved-site-add"
          onClick={() => openSiteDialog({ kind: 'add', url: '', title: '' })}
        >
          <span className={styles.siteAddIcon}>
            <Icon name="plus" size={18} />
          </span>
          <span className={styles.siteName}>Add site</span>
        </button>
      </div>
      {menu && (
        <MenuPopup
          at={menu}
          items={menu.items}
          onClose={() => setMenu(null)}
          testId="saved-site-menu"
        />
      )}
    </div>
  );
}
