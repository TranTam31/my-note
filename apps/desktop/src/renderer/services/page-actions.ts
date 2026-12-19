// Page operations started outside an editor (sidebar, trash, page header). Each one saves the
// open editors first, runs in the worker, then patches the editors that show the result (§8.5).
import type { BlockRow } from '@mynote/model';
import type { Operations, Position, TreeChange } from '../../shared/bridge';
import { applyChangeEverywhere, flushEditors } from '../editor/saving/open-editors';
import { call, errorMessage } from './bridge';
import { notify } from './notices';
import { bumpRevision } from './workspace';

/** A page dragged from the sidebar: its ID, under this drag data type. */
export const PAGE_DRAG_TYPE = 'application/x-mynote-page';

async function finish(change: TreeChange): Promise<void> {
  await applyChangeEverywhere(change);
  bumpRevision();
}

function report(error: unknown): void {
  notify({ message: errorMessage(error), tone: 'error' });
}

export async function createPage(
  parentId: string,
  position?: Position,
  title?: string,
): Promise<BlockRow | null> {
  try {
    await flushEditors();
    const { page, change } = await call('pages.create', {
      parentId,
      ...(position ? { position } : {}),
      ...(title !== undefined ? { title } : {}),
    });
    await finish(change);
    return page;
  } catch (error) {
    report(error);
    return null;
  }
}

export async function updatePage(
  id: string,
  update: Omit<Operations['pages.update']['payload'], 'id'>,
): Promise<boolean> {
  try {
    await call('pages.update', { id, ...update });
    bumpRevision();
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/** Locks a page against editing or unlocks it (§6.3); every view of it follows. */
export function setPageLocked(id: string, locked: boolean): Promise<boolean> {
  return updatePage(id, { locked });
}

export async function duplicatePage(id: string): Promise<BlockRow | null> {
  try {
    await flushEditors();
    const { page, change } = await call('pages.duplicate', { id });
    await finish(change);
    return page;
  } catch (error) {
    report(error);
    return null;
  }
}

/** Moves a page and offers Undo, which puts it back with its old key (§9.1). */
export async function movePage(
  id: string,
  parentId: string,
  position: Position = {},
  options: { undo?: boolean } = {},
): Promise<boolean> {
  try {
    await flushEditors();
    const { previous, change } = await call('blocks.move', { id, parentId, position });
    await finish(change);
    if (options.undo !== false) {
      notify({
        message: 'Page moved.',
        action: {
          label: 'Undo',
          run: () =>
            void (async () => {
              try {
                await flushEditors();
                const back = await call('blocks.move', {
                  id,
                  parentId: previous.parentId!,
                  sortKey: previous.sortKey,
                });
                await finish(back.change);
              } catch (error) {
                report(error);
              }
            })(),
        },
      });
    }
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

export async function trashPage(id: string): Promise<boolean> {
  try {
    await flushEditors();
    await finish(await call('blocks.trash', { id }));
    notify({
      message: 'Page moved to the trash.',
      action: { label: 'Restore', run: () => void restorePage(id) },
    });
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

export async function restorePage(id: string): Promise<boolean> {
  try {
    await flushEditors();
    await finish(await call('blocks.restore', { id }));
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}

/** Deletes pages from the trash for good; with no IDs, empties the trash. */
export async function purgePages(ids?: string[]): Promise<boolean> {
  try {
    await call('trash.purge', ids ? { ids } : {});
    bumpRevision();
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}
