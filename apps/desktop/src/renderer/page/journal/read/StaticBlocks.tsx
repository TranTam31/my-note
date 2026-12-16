// Stored blocks drawn without an editor (ARCHITECTURE.md §14.3: the read-only views render stored
// blocks statically). Text keeps its marks, links and mentions; lists, toggles, callouts, quotes,
// code, equations, tables, media and column layouts get a plain read-only form. Nothing here is
// editable: a click on a mention or a link opens it, a toggle opens and closes for this view only.
import {
  assetUrl,
  topicLabel,
  topicsOf,
  type AssetBlockProps,
  type BlockRow,
  type BookmarkProps,
  type EmbedProps,
  type Inline,
  type TableGrid,
  type TextStyles,
  type Topic,
} from '@mynote/model';
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { renderTex } from '../../../blocks/equation/katex';
import { linkClickHandlers } from '../../../services/links';
import { howFromEvent, nav } from '../../../services/navigation';
import { displayTitle, useTarget } from '../../../services/targets';
import { useTopics } from '../../../services/topics';
import { Icon } from '../../../ui/icon/Icon';
import styles from './StaticBlocks.module.css';

export interface StaticBlocksProps {
  rows: readonly BlockRow[];
  /** The blocks drawn, in order, each with its subtree; the others are read as their children. */
  roots: readonly string[];
}

interface Tree {
  byId: Map<string, BlockRow>;
  children: Map<string, BlockRow[]>;
}

function treeOf(rows: readonly BlockRow[]): Tree {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const children = new Map<string, BlockRow[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  for (const list of children.values()) list.sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
  return { byId, children };
}

/** Whether a block shows nothing: an empty paragraph with no children. */
export function isBlank(row: BlockRow, rows: readonly BlockRow[]): boolean {
  if (row.type !== 'paragraph') return false;
  const content = Array.isArray(row.content) ? (row.content as Inline[]) : [];
  const empty = content.every((item) => item.type === 'text' && item.text.trim() === '');
  return empty && !rows.some((other) => other.parentId === row.id);
}

export function StaticBlocks({ rows, roots }: StaticBlocksProps) {
  const tree = useMemo(() => treeOf(rows), [rows]);
  const topics = useTopics();
  const list = roots.flatMap((id) => {
    const row = tree.byId.get(id);
    return row ? [row] : [];
  });
  return (
    <div className={styles.blocks} data-testid="static-blocks">
      <BlockList rows={list} tree={tree} topics={topics} />
    </div>
  );
}

function BlockList({
  rows,
  tree,
  topics,
}: {
  rows: readonly BlockRow[];
  tree: Tree;
  topics: readonly Topic[];
}) {
  const numbers = listNumbers(rows);
  return (
    <>
      {rows.map((row, i) => (
        <StaticBlock key={row.id} row={row} tree={tree} topics={topics} number={numbers[i]!} />
      ))}
    </>
  );
}

/** Each numbered item's number: runs of them count up from 1 (or a run's stored start). */
function listNumbers(rows: readonly BlockRow[]): number[] {
  const out: number[] = [];
  let n = 0;
  for (const row of rows) {
    if (row.type !== 'numberedListItem') n = 0;
    else if (n === 0) {
      const start = (row.props as { start?: number }).start;
      n = typeof start === 'number' ? start : 1;
    } else n += 1;
    out.push(n);
  }
  return out;
}

function colorStyle(props: { textColor?: string; backgroundColor?: string }): CSSProperties {
  const style: CSSProperties = {};
  if (props.textColor && props.textColor !== 'default') {
    style.color = `var(--c-${props.textColor}-tx)`;
  }
  if (props.backgroundColor && props.backgroundColor !== 'default') {
    style.background = `var(--c-${props.backgroundColor}-bg)`;
  }
  return style;
}

function StaticBlock({
  row,
  tree,
  topics,
  number,
}: {
  row: BlockRow;
  tree: Tree;
  topics: readonly Topic[];
  number: number;
}) {
  const props = (row.props ?? {}) as Record<string, unknown>;
  const kids = tree.children.get(row.id) ?? [];
  const [open, setOpen] = useState(props.open === true);
  const content = Array.isArray(row.content) ? (row.content as Inline[]) : [];
  const text = <InlineText content={content} />;
  const chip = <TopicChip props={row.props} topics={topics} />;
  const children = kids.length > 0 && (
    <div className={styles.children}>
      <BlockList rows={kids} tree={tree} topics={topics} />
    </div>
  );
  const line = (body: ReactNode, marker?: ReactNode, className?: string) => (
    <div className={[styles.line, className].filter(Boolean).join(' ')} style={colorStyle(props)}>
      {marker !== undefined && <span className={styles.marker}>{marker}</span>}
      <div className={styles.text}>
        {body}
        {chip}
      </div>
    </div>
  );
  const shell = (inner: ReactNode) => (
    <div className={styles.block} data-id={row.id} data-type={row.type}>
      {inner}
    </div>
  );

  switch (row.type) {
    case 'heading': {
      const level = (props.level as number | undefined) ?? 1;
      return shell(
        <>
          {line(text, undefined, styles[`h${level}`])}
          {children}
        </>,
      );
    }
    case 'bulletListItem':
      return shell(
        <>
          {line(text, '•')}
          {children}
        </>,
      );
    case 'numberedListItem':
      return shell(
        <>
          {line(text, `${number}.`)}
          {children}
        </>,
      );
    case 'checkListItem':
      return shell(
        <>
          {line(
            <span className={props.checked === true ? styles.checked : undefined}>{text}</span>,
            <span
              className={styles.check}
              role="img"
              aria-label={props.checked === true ? 'Done' : 'Not done'}
              data-checked={props.checked === true ? 'true' : undefined}
            >
              {props.checked === true && <Icon name="tick" size={11} />}
            </span>,
          )}
          {children}
        </>,
      );
    case 'toggleListItem':
    case 'toggleHeading': {
      const level = (props.level as number | undefined) ?? 1;
      return shell(
        <>
          {line(
            text,
            <button
              type="button"
              className={styles.twisty}
              aria-expanded={open}
              aria-label={open ? 'Close' : 'Open'}
              data-testid="static-toggle"
              onClick={() => setOpen(!open)}
            >
              <Icon name={open ? 'chev-down' : 'chev'} size={12} />
            </button>,
            row.type === 'toggleHeading' ? styles[`h${level}`] : undefined,
          )}
          {open && children}
        </>,
      );
    }
    case 'quote':
      return shell(
        <div className={styles.quote}>
          {line(text)}
          {children}
        </div>,
      );
    case 'callout':
      return shell(
        <div className={styles.callout} style={colorStyle(props)}>
          {line(text, typeof props.icon === 'string' && props.icon !== '' ? props.icon : '💡')}
          {children}
        </div>,
      );
    case 'codeBlock':
      return shell(
        <>
          <pre className={styles.code}>
            <code>{content.map((item) => (item.type === 'text' ? item.text : '')).join('')}</code>
          </pre>
          {chip}
        </>,
      );
    case 'equation': {
      const source = content.map((item) => (item.type === 'text' ? item.text : '')).join('');
      const rendered = renderTex(source, true);
      return shell(
        <>
          {rendered.html ? (
            <div
              className={styles.equation}
              // KaTeX's own markup, built from the source with `trust: false` (katex.ts).
              dangerouslySetInnerHTML={{ __html: rendered.html }}
            />
          ) : (
            <pre className={styles.code}>{source}</pre>
          )}
          {chip}
        </>,
      );
    }
    case 'divider':
      return shell(<hr className={styles.divider} />);
    case 'image': {
      const media = props as unknown as AssetBlockProps;
      return shell(
        <figure className={styles.figure}>
          <img
            className={styles.image}
            src={assetUrl(media.assetId)}
            alt={media.caption ?? media.name ?? ''}
            style={media.width ? { width: media.width } : undefined}
          />
          {media.caption && <figcaption>{media.caption}</figcaption>}
          {chip}
        </figure>,
      );
    }
    case 'file': {
      const media = props as unknown as AssetBlockProps;
      return shell(line(media.name ?? 'File', <Icon name="file" size={14} />));
    }
    case 'bookmark':
    case 'embed': {
      const link = props as unknown as BookmarkProps | EmbedProps;
      return shell(
        line(
          <a className={styles.link} href={link.url} {...linkClickHandlers(link.url)}>
            {link.title || link.url}
          </a>,
          <Icon name="link" size={14} />,
        ),
      );
    }
    case 'table':
      return shell(
        <>
          <StaticTable grid={row.content as TableGrid | null} />
          {chip}
        </>,
      );
    case 'columnList':
      return shell(
        <div className={styles.columns}>
          <BlockList rows={kids} tree={tree} topics={topics} />
        </div>,
      );
    case 'column':
      return shell(
        <div className={styles.column}>
          <BlockList rows={kids} tree={tree} topics={topics} />
        </div>,
      );
    case 'page':
    case 'database':
      return shell(line(<PageLink id={row.id} />));
    case 'paragraph':
      return shell(
        <>
          {line(text)}
          {children}
        </>,
      );
    default: {
      const fallback = typeof row.content === 'string' ? row.content : '';
      return shell(
        <>
          {line(content.length > 0 ? text : fallback)}
          {children}
        </>,
      );
    }
  }
}

/** A block's topics as one chip, names in the tree's order, coloured as the first. */
function TopicChip({ props, topics }: { props: unknown; topics: readonly Topic[] }) {
  const ids = topicsOf(props);
  const shown = topics.filter((t) => ids.includes(t.id));
  if (shown.length === 0) return null;
  const ordered = ids.flatMap((id) => shown.filter((t) => t.id === id));
  return (
    <span
      className={styles.chip}
      data-topic-color={ordered[0]!.color}
      data-testid="static-topic-chip"
    >
      {ordered.map((t) => topicLabel(topics, t.id)).join(', ')}
    </span>
  );
}

function StaticTable({ grid }: { grid: TableGrid | null }) {
  if (!grid || !Array.isArray(grid.rows)) return null;
  const headerRows = grid.headerRows ?? 0;
  const headerCols = grid.headerCols ?? 0;
  return (
    <table className={styles.table}>
      <tbody>
        {grid.rows.map((row, r) => (
          <tr key={row.id}>
            {row.cells.map((cell, c) => {
              const Cell = r < headerRows || c < headerCols ? 'th' : 'td';
              return (
                <Cell key={cell.id} style={colorStyle(cell.props ?? {})}>
                  <InlineText content={cell.content} />
                </Cell>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function styled(text: string, s: TextStyles, key: number): ReactNode {
  let node: ReactNode = text;
  if (s.code) node = <code className={styles.inlineCode}>{node}</code>;
  if (s.bold) node = <strong>{node}</strong>;
  if (s.italic) node = <em>{node}</em>;
  if (s.underline) node = <u>{node}</u>;
  if (s.strike) node = <s>{node}</s>;
  const color = colorStyle(s);
  return Object.keys(color).length > 0 ? (
    <span key={key} style={color}>
      {node}
    </span>
  ) : (
    <span key={key}>{node}</span>
  );
}

export function InlineText({ content }: { content: readonly Inline[] }) {
  return (
    <>
      {content.map((item, i) => {
        switch (item.type) {
          case 'text':
            return styled(item.text, item.styles, i);
          case 'link':
            return (
              <a key={i} className={styles.link} href={item.href} {...linkClickHandlers(item.href)}>
                {item.content.map((part, j) => styled(part.text, part.styles, j))}
              </a>
            );
          case 'mention':
            return <PageLink key={i} id={item.targetId} />;
          case 'webMention':
            return (
              <a key={i} className={styles.link} href={item.url} {...linkClickHandlers(item.url)}>
                {item.title || item.url}
              </a>
            );
          case 'equation': {
            const rendered = renderTex(item.expression, false);
            return rendered.html ? (
              <span key={i} dangerouslySetInnerHTML={{ __html: rendered.html }} />
            ) : (
              <code key={i} className={styles.inlineCode}>
                {item.expression}
              </code>
            );
          }
          default:
            return null;
        }
      })}
    </>
  );
}

/** A mention of a page or block: its icon and title; a click opens it. */
function PageLink({ id }: { id: string }) {
  const target = useTarget(id);
  const gone = target !== undefined && target.state !== 'live';
  return (
    <button
      type="button"
      className={styles.mention}
      data-gone={gone ? 'true' : undefined}
      data-testid="static-mention"
      onClick={(event) => nav.openBlock(id, howFromEvent(event))}
      onAuxClick={(event) => {
        if (event.button === 1) nav.openBlock(id, 'newTab');
      }}
    >
      <span aria-hidden="true">{target?.icon ?? '📄'}</span>
      <span className={styles.mentionTitle}>{displayTitle(target) || 'Untitled'}</span>
    </button>
  );
}
