// Editor halves of the block and inline equations (PLAN.md P11.5, ARCHITECTURE.md §7.4). The LaTeX
// source is the node's plain content, so typing, undo, copy and search treat it as text; the
// editor shows KaTeX's drawing and edits the source in BlockNote's popup (`hasPreview`): Enter on
// a selected block equation opens it, Enter or OK closes it, Shift+Enter adds a line. An inline
// equation's popup is open while the caret is inside its source.
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react';
import { SourceBlockWithPreview, SourceInlineContentWithPreview } from '@blocknote/react';
import { useState, type ReactNode } from 'react';
import { renderTex } from './katex';
import styles from './equation.module.css';

/** The source of plain content, whichever shape the editor hands it over in. */
export function plainSource(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => String((part as { text?: unknown }).text ?? '')).join('');
  }
  return '';
}

/**
 * The drawing for a source, and its error. While a source has an error, the last drawing that
 * worked stays up (BlockNote shows the error under the source in the popup).
 */
function usePreview(source: string, display: boolean): { preview?: ReactNode; error?: string } {
  const [lastGood, setLastGood] = useState<string | undefined>(undefined);
  const { html, error } = source.trim() === '' ? {} : renderTex(source, display);
  // Remember the latest drawing that worked (state adjusted while rendering, as React allows).
  if (html !== undefined && html !== lastGood) setLastGood(html);
  if (source.trim() === '') return {};
  const shown = html ?? lastGood;
  const preview =
    shown === undefined ? undefined : (
      <span
        className={display ? styles.display : styles.inline}
        // KaTeX's markup, built from the source with `trust: false` (katex.ts).
        dangerouslySetInnerHTML={{ __html: shown }}
      />
    );
  return { preview, ...(error === undefined ? {} : { error }) };
}

function BlockEquation({
  block,
  editor,
  contentRef,
}: {
  block: { id: string; type: string; props: Record<string, unknown>; content?: unknown };
  editor: Parameters<typeof SourceBlockWithPreview>[0]['editor'];
  contentRef: (node: HTMLElement | null) => void;
}) {
  const source = plainSource(block.content);
  const { preview, error } = usePreview(source, true);
  return (
    <div className={styles.block} data-testid="equation-block">
      <SourceBlockWithPreview
        block={block as never}
        editor={editor}
        contentRef={contentRef}
        source={source}
        preview={preview}
        error={error}
        emptySourcePlaceholder="Add a TeX equation"
        errorPreview="Invalid equation"
        sourcePlaceholder="E = mc^2"
      />
    </div>
  );
}

export const equationBlockSpec = createReactBlockSpec(
  { type: 'equation', propSchema: {}, content: 'plain' },
  {
    // `code`: ProseMirror keeps the source's line breaks when it reads typed text back from the
    // page (without it, a Shift+Enter line turned into a space at the next key).
    // `highlight`: the source is coloured as TeX by the code blocks' highlighter (PLAN.md P11.10).
    meta: { hasPreview: true, code: true, highlight: () => 'latex' },
    render: (props) => <BlockEquation {...props} />,
    // Other apps get the source between `$$`, as Notion and Markdown write it.
    toExternalHTML: ({ contentRef }) => (
      <p>
        $$
        <span ref={contentRef} />
        $$
      </p>
    ),
  },
);

function InlineEquation(props: Parameters<typeof SourceInlineContentWithPreview>[0]) {
  const { preview, error } = usePreview(props.source, false);
  return (
    <span className={styles.inlineEquation} data-testid="equation-inline">
      <SourceInlineContentWithPreview
        {...props}
        preview={preview}
        error={error}
        emptySourcePlaceholder="New equation"
        errorPreview="Invalid equation"
        sourcePlaceholder="E = mc^2"
      />
    </span>
  );
}

export const inlineEquationSpec = createReactInlineContentSpec(
  { type: 'inlineEquation', propSchema: {}, content: 'plain' },
  {
    meta: { hasPreview: true, highlight: () => 'latex' },
    render: ({ inlineContent, editor, node, getPos, contentRef }) => (
      <InlineEquation
        editor={editor}
        node={node}
        getPos={getPos}
        contentRef={contentRef}
        source={plainSource(inlineContent.content)}
      />
    ),
    toExternalHTML: ({ contentRef }) => (
      <span>
        $<span ref={contentRef} />$
      </span>
    ),
  },
);
