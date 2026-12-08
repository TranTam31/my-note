// The workspace menu at the top of the sidebar (ARCHITECTURE.md §11.4): the open workspace's name,
// and the others known on this device (the default one always), to switch to. Switching reloads
// the window, so the list is read once per load.
import { useEffect, useState } from 'react';
import type { WorkspaceList } from '../../../shared/bridge';
import { switchWorkspace } from '../../dialogs/import-report/archive';
import { call } from '../../services/bridge';
import { Menu, type MenuItem } from '../../ui/menu/Menu';
import styles from './Sidebar.module.css';

const FALLBACK: WorkspaceList = { current: { name: 'MyNote', isDefault: true }, others: [] };

export function WorkspaceMenu() {
  const [list, setList] = useState<WorkspaceList>(FALLBACK);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    call('workspace.list', {})
      .then((next) => {
        if (!cancelled) setList(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const items = (): MenuItem[] => [
    { label: list.current.name, icon: 'tick', disabled: true, run: () => undefined },
    ...(list.others.length === 0
      ? [
          {
            label: 'No other workspaces yet',
            disabled: true,
            separated: true,
            run: () => undefined,
          },
        ]
      : list.others.map((other, index) => ({
          label: other.isDefault ? `${other.name} (default)` : other.name,
          separated: index === 0,
          run: () => {
            switchWorkspace(other.token);
            // Tokens are used once: a switch that failed needs a fresh list.
            setGeneration((n) => n + 1);
          },
        }))),
  ];

  return (
    <Menu
      label="Switch workspace"
      testId="workspace-menu"
      className={styles.workspace}
      items={items}
    >
      <span className={styles.avatar} aria-hidden="true">
        {list.current.name.slice(0, 1).toUpperCase() || 'M'}
      </span>
      <span className={styles.workspaceName} data-testid="workspace-name">
        {list.current.name}
      </span>
    </Menu>
  );
}
