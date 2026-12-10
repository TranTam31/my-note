// A web tab (PLAN.md P12.2, design/web-tabs.html): the web bar, then the page. The page itself is
// a native view the main process draws over this element's box; this component reports where the
// box is, and draws in its place the start page, MyNote's error page, or a snapshot of the page
// while a dialog, a menu or the floating sidebar covers it.
import { displayAddress, readTypedAddress } from '@mynote/model';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BrowserChoice, WebTabStatus } from '../../../shared/bridge';
import { browserProfileItems } from '../../blocks/media/LinkActions';
import { copyLink, loadBrowsers, openLink } from '../../services/links';
import { notify } from '../../services/notices';
import { savedSites, siteFor, useSavedSites } from '../../services/saved-sites';
import { useWebTabStatus, webTabs } from '../../services/web-tabs';
import { useZoomFlash, zoomWebTab } from '../../services/zoom';
import { Button } from '../../ui/button/Button';
import { IconButton } from '../../ui/button/IconButton';
import { useCovered } from '../../ui/covered';
import { Icon } from '../../ui/icon/Icon';
import { popupNativeMenu } from '../../services/native-menu';
import type { WebTab } from '../tabs/tabs';
import { openSiteDialog } from './SiteDialog';
import { StartPage } from './StartPage';
import { ZoomIndicator } from '../view/ZoomIndicator';
import styles from './WebTab.module.css';
import { useFind } from '../../services/find';
import { WebFind } from './WebFind';

export interface WebTabViewProps {
  tab: WebTab;
  /** The tab goes to an address, or to the start page (null). */
  onUrl(url: string | null): void;
}

/** Asks for the address bar of the shown web tab (Ctrl+L). */
export const FOCUS_ADDRESS_EVENT = 'mynote:web-address';

export function WebTabView({ tab, onUrl }: WebTabViewProps) {
  const status = useWebTabStatus(tab.id);
  const covered = useCovered();
  const host = useRef<HTMLDivElement>(null);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const failed = tab.url !== null && status?.error !== undefined;
  /** The tab is on an address that opened: its page belongs in the box below the bar. */
  const onPage = tab.url !== null && !failed;

  // Where the page goes, in window coordinates.
  const bounds = useCallback(() => {
    const rect = host.current?.getBoundingClientRect();
    return rect
      ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
      : { x: 0, y: 0, width: 0, height: 0 };
  }, []);

  // The native view follows this element's box while nothing covers it. When something does, a
  // picture of the page is taken first (a hidden view gives none), then the view is hidden.
  useLayoutEffect(() => {
    if (!onPage || tab.url === null) {
      webTabs.show(null);
      return;
    }
    if (covered) {
      let live = true;
      void webTabs.snapshot(tab.id).then((image) => {
        if (!live) return;
        setSnapshot(image);
        webTabs.show(null);
      });
      return () => {
        live = false;
      };
    }
    const focus = !(document.activeElement instanceof HTMLInputElement);
    webTabs.show(tab.id, { url: tab.url, bounds: bounds(), focus });
    const element = host.current;
    const place = () => webTabs.show(tab.id, { bounds: bounds() });
    const observer = new ResizeObserver(place);
    if (element) observer.observe(element);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
    // tab.url is read when the page is first shown; later changes come from the page itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onPage, covered, tab.id, bounds]);

  // Leaving the tab (another tab, closing it) hides its page.
  useEffect(() => () => webTabs.show(null), []);

  // The page's own navigation moves the tab's address.
  useEffect(() => {
    if (tab.url !== null && status?.url && status.url !== tab.url) onUrl(status.url);
  }, [status?.url, tab.url, onUrl]);

  useEffect(() => {
    const onFocusAddress = () => setEditing(true);
    window.addEventListener(FOCUS_ADDRESS_EVENT, onFocusAddress);
    return () => window.removeEventListener(FOCUS_ADDRESS_EVENT, onFocusAddress);
  }, []);

  const go = (text: string) => {
    const typed = readTypedAddress(text);
    if (!typed) return;
    if (typed.kind === 'refused') {
      notify({
        message: `Web tabs open only web addresses (http and https), not “${typed.scheme}:”.`,
        tone: 'error',
      });
      return;
    }
    setEditing(false);
    onUrl(typed.url);
    webTabs.navigate(tab.id, typed.url);
  };

  const state = tab.url === null ? 'start' : failed ? 'error' : 'page';
  const finding = useFind().tabId === tab.id;
  return (
    <div
      className={styles.webTab}
      data-testid="web-tab-view"
      data-tab-id={tab.id}
      data-state={state}
      data-covered={covered || undefined}
      data-loading={status?.loading || undefined}
    >
      <WebBar
        tab={tab}
        status={status}
        editing={editing}
        onEdit={setEditing}
        onGo={go}
        onStart={() => {
          setEditing(true);
          onUrl(null);
        }}
        onLeaveStart={() => {
          if (status?.url) onUrl(status.url);
        }}
      />
      {finding && state === 'page' && (
        <div className={styles.findRow}>
          <WebFind tabId={tab.id} />
        </div>
      )}
      <div className={styles.body} ref={host} data-testid="web-host">
        {status?.loading && tab.url !== null && <div className={styles.progress} />}
        {state === 'start' && <StartPage onGo={go} />}
        {state === 'error' && status?.error && (
          <ErrorPage
            error={status.error}
            onRetry={() => webTabs.command(tab.id, 'reload')}
            onOpenOutside={() => openLink(status.error!.url || tab.url!)}
          />
        )}
        {state === 'page' && covered && snapshot !== null && (
          <img className={styles.snapshot} src={snapshot} alt="" data-testid="web-snapshot" />
        )}
      </div>
    </div>
  );
}

function WebBar({
  tab,
  status,
  editing,
  onEdit,
  onGo,
  onStart,
  onLeaveStart,
}: {
  tab: WebTab;
  status: WebTabStatus | undefined;
  editing: boolean;
  onEdit(editing: boolean): void;
  onGo(text: string): void;
  onStart(): void;
  onLeaveStart(): void;
}) {
  const onStartPage = tab.url === null;
  const loading = !onStartPage && status?.loading === true;
  // From the start page, Back returns to the page the tab was on.
  const canGoBack = onStartPage ? Boolean(status?.url) : status?.canGoBack === true;
  const canGoForward = !onStartPage && status?.canGoForward === true;
  return (
    <header className={styles.bar} data-testid="web-bar">
      <div className={styles.nav}>
        <IconButton
          icon="back"
          label="Back"
          title="Back (Alt+Left)"
          data-testid="web-back"
          disabled={!canGoBack}
          onClick={() => (onStartPage ? onLeaveStart() : webTabs.command(tab.id, 'back'))}
        />
        <IconButton
          icon="fwd"
          label="Forward"
          title="Forward (Alt+Right)"
          data-testid="web-forward"
          disabled={!canGoForward}
          onClick={() => webTabs.command(tab.id, 'forward')}
        />
        <IconButton
          icon={loading ? 'x' : 'reload'}
          label={loading ? 'Stop' : 'Reload'}
          title={loading ? 'Stop (Esc)' : 'Reload (F5)'}
          data-testid="web-reload"
          disabled={onStartPage}
          onClick={() => webTabs.command(tab.id, loading ? 'stop' : 'reload')}
        />
        <IconButton
          icon="home"
          label="Start page"
          data-testid="web-start"
          disabled={onStartPage}
          onClick={onStart}
        />
      </div>
      <Address
        url={tab.url}
        editing={editing && !onStartPage}
        onEdit={onEdit}
        onGo={onGo}
        star={
          tab.url !== null && (
            <>
              <WebZoom tabId={tab.id} zoom={status?.zoom ?? 1} />
              <SaveStar url={tab.url} status={status} />
            </>
          )
        }
      />
      {tab.url !== null && <OpenOutside url={tab.url} />}
      <MoreMenu />
    </header>
  );
}

/** The page's zoom, kept per site by Chromium in the private session (PLAN.md P13.3). */
function WebZoom({ tabId, zoom }: { tabId: string; zoom: number }) {
  const flash = useZoomFlash(tabId);
  return (
    <ZoomIndicator zoom={zoom} flash={flash} onChange={(change) => zoomWebTab(tabId, change)} />
  );
}

/** ★: saves the page to the start page, or edits it when it is saved (filled). */
function SaveStar({ url, status }: { url: string; status: WebTabStatus | null | undefined }) {
  const sites = useSavedSites();
  const saved = siteFor(sites, url);
  const favicon = status?.favicon;
  // A site saved without an icon (by hand) takes the page's icon once it is visited.
  useEffect(() => {
    if (saved && saved.iconAssetId === null && favicon) {
      void savedSites.update(saved.id, { favicon });
    }
  }, [saved, favicon]);
  return (
    <IconButton
      icon={saved ? 'star-on' : 'star'}
      label={saved ? 'Saved to the start page' : 'Save to the start page'}
      size="small"
      className={saved ? styles.starred : undefined}
      data-testid="web-save"
      data-saved={saved ? true : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() =>
        openSiteDialog(
          saved
            ? { kind: 'edit', site: saved }
            : {
                kind: 'add',
                url,
                title: status?.title ?? '',
                ...(status?.favicon ? { favicon: status.favicon } : {}),
              },
        )
      }
    />
  );
}

function Address({
  url,
  editing,
  onEdit,
  onGo,
  star,
}: {
  url: string | null;
  editing: boolean;
  onEdit(editing: boolean): void;
  onGo(text: string): void;
  star: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (url === null) {
    return <div className={styles.addressSpacer} />;
  }
  const shown = displayAddress(url);
  return (
    <div className={`${styles.address} ${editing ? styles.editing : ''}`}>
      {editing ? (
        <AddressInput url={url} onEdit={onEdit} onGo={onGo} />
      ) : (
        <button
          type="button"
          className={styles.addressText}
          data-testid="web-address"
          data-url={url}
          title={url}
          onClick={() => onEdit(true)}
        >
          <span className={styles.host}>{shown.host}</span>
          <span className={styles.path}>{shown.rest}</span>
        </button>
      )}
      {star}
      <IconButton
        icon={copied ? 'tick' : 'copy'}
        label={copied ? 'Copied' : 'Copy link'}
        size="small"
        data-testid="web-copy-link"
        data-copied={copied || undefined}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void copyLink(url).then(setCopied)}
      />
    </div>
  );
}

/** The address being edited: mounted when editing starts, with the whole address selected. */
function AddressInput({
  url,
  onEdit,
  onGo,
}: {
  url: string;
  onEdit(editing: boolean): void;
  onGo(text: string): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(url);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <input
      ref={input}
      value={draft}
      aria-label="Address"
      data-testid="web-address-input"
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onEdit(false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          onGo(draft);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onEdit(false);
        }
      }}
    />
  );
}

/**
 * Open in browser ▾: a menu of the computer's browser profiles (PLAN.md P12.1), or the default
 * browser when none is found. The bar's menus are native, so the page is never hidden for them.
 */
function OpenOutside({ url }: { url: string }) {
  const open = async (button: HTMLElement) => {
    const browsers: BrowserChoice[] = await loadBrowsers();
    const profiles = browserProfileItems(url, browsers);
    await popupNativeMenu(
      button,
      profiles.length > 0
        ? profiles
        : [{ label: 'Default browser', run: () => openLink(url), testId: 'web-open-default' }],
    );
  };
  return (
    <button
      type="button"
      className={styles.openIn}
      data-testid="web-open-outside"
      title="Open this page in a browser profile"
      aria-haspopup="menu"
      onClick={(event) => void open(event.currentTarget)}
    >
      <Icon name="external" size={14} />
      Open in browser
      <Icon name="chev-down" size={14} />
    </button>
  );
}

function MoreMenu() {
  return (
    <IconButton
      icon="dots"
      label="More"
      data-testid="web-more"
      aria-haspopup="menu"
      onClick={(event) =>
        void popupNativeMenu(event.currentTarget, [
          { label: 'Clear private data', run: () => void webTabs.clearData() },
        ])
      }
    />
  );
}

/** Chromium's error names, in plain words. */
function errorText(error: NonNullable<WebTabStatus['error']>): { title: string; detail: string } {
  const name = error.description.replace(/^net::/, '');
  if (name.startsWith('ERR_CERT') || name.includes('SSL')) {
    return {
      title: 'This site’s connection is not secure',
      detail: 'Its certificate could not be checked, so MyNote did not open it.',
    };
  }
  if (name === 'ERR_NAME_NOT_RESOLVED') {
    return { title: 'This site can’t be found', detail: 'Check the address, or your connection.' };
  }
  if (name === 'ERR_INTERNET_DISCONNECTED') {
    return { title: 'No internet connection', detail: 'Connect, then try again.' };
  }
  if (name === 'ERR_CONNECTION_TIMED_OUT' || name === 'ERR_TIMED_OUT') {
    return { title: 'This site took too long to answer', detail: 'Try again in a moment.' };
  }
  if (name === 'ERR_BLOCKED_BY_CLIENT' || name === 'ERR_BLOCKED_BY_RESPONSE') {
    return { title: 'This page can’t be shown here', detail: 'Open it in your browser instead.' };
  }
  if (name === 'PAGE_CRASHED') {
    return { title: 'This page stopped working', detail: 'Try again to load it once more.' };
  }
  return {
    title: 'This page could not be opened',
    detail: 'Try again, or open it in your browser.',
  };
}

function ErrorPage({
  error,
  onRetry,
  onOpenOutside,
}: {
  error: NonNullable<WebTabStatus['error']>;
  onRetry(): void;
  onOpenOutside(): void;
}) {
  const text = errorText(error);
  return (
    <div className={styles.error} data-testid="web-error" data-code={error.code}>
      <div>
        <Icon name="warn" size={28} />
        <h2>{text.title}</h2>
        <p>{text.detail}</p>
        <p className={styles.errorCode}>
          <code>{error.description}</code>
        </p>
        <div className={styles.errorRow}>
          <Button variant="primary" onClick={onRetry} data-testid="web-retry">
            Try again
          </Button>
          <Button onClick={onOpenOutside}>Open in browser</Button>
        </div>
      </div>
    </div>
  );
}
