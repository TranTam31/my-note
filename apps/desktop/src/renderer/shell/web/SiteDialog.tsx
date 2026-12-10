// Save to the start page / Edit site (PLAN.md P12.3, design/web-tabs.html `save`): the name and the
// address, with the page's icon when it came from ★. Opened from the bar's ★, the start page's
// Add site and a tile's Edit; a saved site's dialog can also remove it.
import { readTypedAddress } from '@mynote/model';
import { useState, useSyncExternalStore } from 'react';
import type { SavedSite } from '../../../shared/bridge';
import { savedSites } from '../../services/saved-sites';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import dialogStyles from '../../ui/dialog/Dialog.module.css';
import fieldStyles from '../../ui/field/Field.module.css';
import { SiteIcon } from './SiteIcon';
import styles from './WebTab.module.css';

export type SiteDialogRequest =
  /** Save a page: from ★ (with its address, title and icon) or Add site (all empty). */
  { kind: 'add'; url: string; title: string; favicon?: string } | { kind: 'edit'; site: SavedSite };

let current: (SiteDialogRequest & { serial: number }) | null = null;
let serial = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function openSiteDialog(request: SiteDialogRequest): void {
  serial += 1;
  current = { ...request, serial };
  emit();
}

function closeSiteDialog(): void {
  current = null;
  emit();
}

export function SiteDialog() {
  const request = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  if (!request) return null;
  return <SiteForm key={request.serial} request={request} />;
}

function SiteForm({ request }: { request: SiteDialogRequest }) {
  const editing = request.kind === 'edit' ? request.site : null;
  const [title, setTitle] = useState(
    editing ? editing.title : request.kind === 'add' ? request.title : '',
  );
  const [address, setAddress] = useState(
    editing ? editing.url : request.kind === 'add' ? request.url : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const favicon = request.kind === 'add' ? request.favicon : undefined;

  const save = async () => {
    const typed = readTypedAddress(address);
    if (!typed || typed.kind !== 'url') {
      setError(
        typed?.kind === 'refused'
          ? 'Only http and https addresses can be saved.'
          : 'Type the site’s address, such as example.com.',
      );
      return;
    }
    setBusy(true);
    const saved = editing
      ? await savedSites.update(editing.id, { url: typed.url, title })
      : await savedSites.add({
          url: typed.url,
          title,
          ...(favicon && typed.url === (request.kind === 'add' ? request.url : '')
            ? { favicon }
            : {}),
        });
    setBusy(false);
    if (saved) closeSiteDialog();
  };

  const label = editing ? 'Edit site' : 'Save to the start page';
  return (
    <Dialog label={label} heading onClose={closeSiteDialog} testId="site-dialog" width={420}>
      <form
        className={styles.siteForm}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label>
          <span className={fieldStyles.label}>Name</span>
          <input
            className={fieldStyles.input}
            value={title}
            autoFocus
            maxLength={200}
            placeholder="The site’s name"
            data-testid="site-title"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          <span className={fieldStyles.label}>Address</span>
          <input
            className={fieldStyles.input}
            value={address}
            spellCheck={false}
            placeholder="example.com"
            data-testid="site-url"
            onChange={(event) => {
              setAddress(event.target.value);
              setError(null);
            }}
          />
        </label>
        <p
          className={[fieldStyles.message, error ? fieldStyles.error : ''].join(' ')}
          role={error ? 'alert' : undefined}
          data-testid="site-error"
        >
          {error ?? ''}
        </p>
        <div className={dialogStyles.footer}>
          <span className={styles.siteFormIcon}>
            <SiteIcon
              title={title || address}
              {...(editing?.iconAssetId ? { assetId: editing.iconAssetId } : {})}
              {...(favicon ? { src: favicon } : {})}
              size={20}
            />
            {editing?.iconAssetId || favicon
              ? 'Icon from the site'
              : 'A letter until the site gives an icon'}
          </span>
          {editing && (
            <Button
              variant="text"
              data-testid="site-remove"
              onClick={() => {
                closeSiteDialog();
                void savedSites.removeWithUndo(editing);
              }}
            >
              Remove
            </Button>
          )}
          <Button variant="text" onClick={closeSiteDialog}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy} data-testid="site-save">
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
