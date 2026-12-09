// Menu items of the block handle (PLAN.md P4.2) and of a table's row and column handles (P4.5).
import { SideMenuExtension, TableHandlesExtension } from '@blocknote/core/extensions';
import {
  AddButton,
  DeleteButton,
  TableHandleMenu,
  useBlockNoteEditor,
  useComponentsContext,
  useExtensionState,
  usePortalElement,
} from '@blocknote/react';
import { blockTypes, type EditorBlock } from '@mynote/model';
import type { ReactNode } from 'react';
import { isTarget, TURN_INTO, type TurnIntoTarget } from './block-commands';

/** The block whose drag handle menu is open. */
export function useMenuBlock(): EditorBlock | undefined {
  const editor = useBlockNoteEditor();
  return useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  }) as unknown as EditorBlock | undefined;
}

export function MenuItem({
  onClick,
  children,
  checked,
  testId,
}: {
  onClick(): void;
  children: ReactNode;
  checked?: boolean;
  testId?: string;
}) {
  const components = useComponentsContext()!;
  return (
    <components.Generic.Menu.Item
      className="bn-menu-item"
      onClick={onClick}
      {...(checked === undefined ? {} : { checked })}
      {...(testId ? { 'data-testid': testId } : {})}
    >
      {children}
    </components.Generic.Menu.Item>
  );
}

function SubMenu({
  label,
  testId,
  blockId,
  children,
}: {
  label: string;
  testId: string;
  blockId: string;
  children: ReactNode;
}) {
  const components = useComponentsContext()!;
  const portal = usePortalElement();
  return (
    <components.Generic.Menu.Root position="right" sub portalElement={portal}>
      <components.Generic.Menu.Trigger sub>
        <components.Generic.Menu.Item
          className="bn-menu-item"
          subTrigger
          data-testid={testId}
          data-block-id={blockId}
        >
          {label}
        </components.Generic.Menu.Item>
      </components.Generic.Menu.Trigger>
      <components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
        {children}
      </components.Generic.Menu.Dropdown>
    </components.Generic.Menu.Root>
  );
}

/** Turn into (§2.1): text types keep ID, content and children; Page goes through the worker. */
export function TurnIntoMenu({
  turnInto,
  turnIntoPage,
}: {
  turnInto(id: string, target: TurnIntoTarget): void;
  turnIntoPage(id: string): void;
}) {
  const block = useMenuBlock();
  const definition = block ? blockTypes.forEditorBlock(block) : undefined;
  if (!block || !definition?.content || definition.type === 'table') return null;
  return (
    <SubMenu label="Turn into" testId="turn-into" blockId={block.id}>
      {TURN_INTO.map((target) => (
        <MenuItem
          key={target.key}
          checked={isTarget(block, target)}
          testId={`turn-into-${target.key}`}
          onClick={() => turnInto(block.id, target)}
        >
          {target.label}
        </MenuItem>
      ))}
      <MenuItem testId="turn-into-page" onClick={() => turnIntoPage(block.id)}>
        Page
      </MenuItem>
    </SubMenu>
  );
}

export function BlockActionItem({
  label,
  testId,
  run,
  when,
}: {
  label: string;
  testId: string;
  run(block: EditorBlock): void;
  /** Shown only for the blocks this accepts. */
  when?(block: EditorBlock): boolean;
}) {
  const block = useMenuBlock();
  if (!block || (when && !when(block))) return null;
  return (
    <MenuItem testId={testId} onClick={() => run(block)}>
      {label}
    </MenuItem>
  );
}

// ---------------------------------------------------------------------------------------------
// Tables

interface TableCellContent {
  type: 'tableCell';
  props: Record<string, unknown>;
  content: unknown;
}
interface TableContent {
  type: 'tableContent';
  columnWidths: (number | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: (TableCellContent | unknown[])[] }[];
}

function useTableHandle(orientation: 'row' | 'column') {
  const editor = useBlockNoteEditor();
  const state = useExtensionState(TableHandlesExtension, {
    editor,
    selector: (s) =>
      s ? { block: s.block, index: orientation === 'row' ? s.rowIndex : s.colIndex } : undefined,
  });
  return { editor, block: state?.block as unknown as EditorBlock | undefined, index: state?.index };
}

function DuplicateRowOrColumn({ orientation }: { orientation: 'row' | 'column' }) {
  const { editor, block, index } = useTableHandle(orientation);
  if (!block || index === undefined) return null;
  const duplicate = () => {
    const table = block.content as TableContent;
    const copy = <T,>(value: T): T => structuredClone(value);
    const content: TableContent =
      orientation === 'row'
        ? {
            ...table,
            rows: table.rows.flatMap((row, r) => (r === index ? [row, copy(row)] : [row])),
          }
        : {
            ...table,
            columnWidths: table.columnWidths.flatMap((w, c) => (c === index ? [w, w] : [w])),
            rows: table.rows.map((row) => ({
              cells: row.cells.flatMap((cell, c) => (c === index ? [cell, copy(cell)] : [cell])),
            })),
          };
    editor.updateBlock(block.id, { content } as never);
  };
  return (
    <MenuItem testId={`duplicate-${orientation}`} onClick={duplicate}>
      {orientation === 'row' ? 'Duplicate row' : 'Duplicate column'}
    </MenuItem>
  );
}

function HeaderToggle({ orientation }: { orientation: 'row' | 'column' }) {
  const { editor, block, index } = useTableHandle(orientation);
  if (!block || index !== 0) return null;
  const table = block.content as TableContent;
  const key = orientation === 'row' ? 'headerRows' : 'headerCols';
  const on = (table[key] ?? 0) > 0;
  return (
    <MenuItem
      checked={on}
      testId={`header-${orientation}`}
      onClick={() =>
        editor.updateBlock(block.id, { content: { ...table, [key]: on ? undefined : 1 } } as never)
      }
    >
      {orientation === 'row' ? 'Header row' : 'Header column'}
    </MenuItem>
  );
}

/** Row and column handle menu: delete, insert on either side, duplicate, header row or column. */
export function MyTableHandleMenu({ orientation }: { orientation: 'row' | 'column' }) {
  return (
    <TableHandleMenu orientation={orientation}>
      <DeleteButton orientation={orientation} />
      {orientation === 'row' ? (
        <>
          <AddButton orientation="row" side="above" />
          <AddButton orientation="row" side="below" />
        </>
      ) : (
        <>
          <AddButton orientation="column" side="left" />
          <AddButton orientation="column" side="right" />
        </>
      )}
      <DuplicateRowOrColumn orientation={orientation} />
      <HeaderToggle orientation={orientation} />
    </TableHandleMenu>
  );
}
