// The code block's controls under the mouse (PLAN.md P11.3), as in Notion: the language at the top
// left opens a list with a search box (a few letters pick a language); "Wrap" (on by default:
// long lines fold; off: they scroll, per block) and "Copy" sit at the top right. They float in the editor's container over the hovered block: BlockNote's block DOM is
// never changed (its redraws would undo that), and BlockNote's own language <select> is hidden.
import { codeLanguageName, matchCodeLanguages } from '@mynote/model';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { request } from '../services/bridge';
import { notify } from '../services/notices';
import { Button } from '../ui/button/Button';
import { Icon } from '../ui/icon/Icon';
import { inIsland } from '../ui/islands';
import { anchorBelow, Popover, type Anchor } from '../ui/popover/Popover';
import { recentCodeLanguages, rememberCodeLanguage } from './code-language-memory';
import { isPageLocked } from './page-lock';
import styles from './PageEditor.module.css';
import type { MyNoteEditor } from './schema';
import { drawScale } from '../ui/zoom/css-zoom';

interface Hovered {
  id: string;
  top: number;
  left: number;
  right: number;
}

/** Text of a code block, read from the editor (not the highlighted DOM). */
function codeText(editor: MyNoteEditor, id: string): string | null {
  const block = editor.getBlock(id);
  if (!block || block.type !== 'codeBlock') return null;
  return ((block.content ?? []) as { text?: string }[]).map((part) => part.text ?? '').join('');
}

export function CodeBlockControls({
  editor,
  containerRef,
}: {
  editor: MyNoteEditor;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const [picker, setPicker] = useState<{ id: string; at: Anchor } | null>(null);
  // Bumped after a change made here, so the controls read the block again.
  const [, setVersion] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onOver = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || inIsland(target)) return;
      // The controls sit outside the block; hovering them keeps them shown.
      if (target.closest('[data-code-controls]')) return;
      const code = target.closest<HTMLElement>('[data-content-type="codeBlock"]');
      const id = code?.closest<HTMLElement>('.bn-block-outer')?.dataset.id;
      if (!code || !id) {
        setHovered(null);
        return;
      }
      const box = code.getBoundingClientRect();
      const frame = container.getBoundingClientRect();
      // Screen pixels to the page's own (note pages may be zoomed or pinched, PLAN.md P13.3,
      // P13.4).
      const zoom = drawScale(container);
      setHovered({
        id,
        top: (box.top - frame.top) / zoom + 6,
        left: (box.left - frame.left) / zoom + 8,
        right: (frame.right - box.right) / zoom + 8,
      });
    };
    const onLeave = () => setHovered(null);
    container.addEventListener('mouseover', onOver);
    container.addEventListener('mouseleave', onLeave);
    return () => {
      container.removeEventListener('mouseover', onOver);
      container.removeEventListener('mouseleave', onLeave);
    };
  }, [containerRef]);

  const copy = (id: string) => {
    const text = codeText(editor, id);
    if (text === null) return;
    void request('clipboard.writeText', { text }).then((result) =>
      notify(
        result.ok
          ? { message: 'Code copied.' }
          : { message: 'The code could not be copied.', tone: 'error' },
      ),
    );
  };

  const block = hovered ? editor.getBlock(hovered.id) : undefined;
  const props =
    block?.type === 'codeBlock' ? (block.props as { language?: string; wrap?: boolean }) : null;
  const language = props ? String(props.language) : null;
  const wrap = props?.wrap !== false;
  // A locked page's code keeps its language and wrapping; Copy still works (§6.3).
  const locked = isPageLocked(editor);
  const toggleWrap = (id: string) => {
    const target = editor.getBlock(id);
    if (!target || target.type !== 'codeBlock') return;
    editor.updateBlock(target, { props: { wrap: !wrap } } as never);
    setVersion((v) => v + 1);
  };
  // Keep the editor's selection: a click here is not a click in the text.
  const keepSelection = (event: React.MouseEvent) => event.preventDefault();

  return (
    <>
      {hovered && language !== null && (
        <>
          <div
            className={styles.codeControls}
            style={{ top: hovered.top, left: hovered.left }}
            data-code-controls=""
          >
            <button
              type="button"
              className={styles.codeLanguage}
              data-testid="code-language"
              data-language={language}
              disabled={locked}
              onMouseDown={keepSelection}
              onClick={(event) =>
                setPicker({ id: hovered.id, at: anchorBelow(event.currentTarget) })
              }
            >
              {codeLanguageName(language)}
              <Icon name="chev-down" size={12} />
            </button>
          </div>
          <div
            className={styles.codeControls}
            style={{ top: hovered.top, right: hovered.right }}
            data-code-controls=""
            data-testid="code-actions"
          >
            {!locked && (
              <Button
                variant="text"
                size="small"
                aria-pressed={wrap}
                title={wrap ? 'Long lines fold; click to scroll them instead' : 'Fold long lines'}
                className={wrap ? styles.codeWrapOn : undefined}
                data-testid="code-wrap"
                onMouseDown={keepSelection}
                onClick={() => toggleWrap(hovered.id)}
              >
                Wrap
              </Button>
            )}
            <Button
              variant="text"
              size="small"
              icon="copy"
              onMouseDown={keepSelection}
              onClick={() => copy(hovered.id)}
            >
              Copy
            </Button>
          </div>
        </>
      )}
      {picker && (
        <LanguagePicker
          at={picker.at}
          current={String(
            (editor.getBlock(picker.id)?.props as { language?: string } | undefined)?.language ??
              'text',
          )}
          onClose={() => setPicker(null)}
          onCancel={() => {
            setPicker(null);
            editor.focus();
          }}
          onPick={(id) => {
            const target = editor.getBlock(picker.id);
            setPicker(null);
            if (!target || target.type !== 'codeBlock') return;
            rememberCodeLanguage(id);
            editor.updateBlock(target, { props: { language: id } } as never);
            editor.focus();
          }}
        />
      )}
    </>
  );
}

function LanguagePicker({
  at,
  current,
  onClose,
  onCancel,
  onPick,
}: {
  at: Anchor;
  current: string;
  onClose(): void;
  /** Escape: closes and gives the focus back to the code. */
  onCancel(): void;
  onPick(id: string): void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const recent = useMemo(() => recentCodeLanguages(), []);
  const matches = useMemo(() => matchCodeLanguages(query, recent), [query, recent]);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  return (
    <Popover at={at} onClose={onClose} testId="code-language-picker" width={240}>
      <input
        className={styles.codeLanguageSearch}
        autoFocus
        placeholder="Search for a language…"
        aria-label="Search for a language"
        data-testid="code-language-search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((index) => (index + step + matches.length) % Math.max(1, matches.length));
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter') {
            event.preventDefault();
            const pick = matches[active];
            if (pick) onPick(pick.id);
          }
        }}
      />
      <div className={styles.codeLanguageList} role="listbox" ref={listRef}>
        {matches.length === 0 && <div className={styles.codeLanguageEmpty}>No results</div>}
        {matches.map((language, index) => (
          <button
            key={language.id}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            data-index={index}
            data-language={language.id}
            data-testid="code-language-option"
            className={styles.codeLanguageOption}
            onMouseMove={() => setActive(index)}
            onClick={() => onPick(language.id)}
          >
            {language.name}
            {language.id === current && <Icon name="tick" size={14} />}
          </button>
        ))}
      </div>
    </Popover>
  );
}
