// Ctrl+Alt+← and Ctrl+Alt+→ in the Journal's weeks and month views (§14.3): the previous and next
// week or month. Only the view on screen answers: tabs kept mounted while hidden draw nothing, so
// the element the returned ref is put on has no boxes there.
import { useEffect, useRef, type RefObject } from 'react';

export function useStepKeys<T extends HTMLElement = HTMLDivElement>(
  onStep: (step: -1 | 1) => void,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const handler = useRef(onStep);
  useEffect(() => {
    handler.current = onStep;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.ctrlKey || !event.altKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const element = ref.current;
      if (!element?.isConnected || element.getClientRects().length === 0) return;
      // A modal dialog over the view keeps its keys.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      handler.current(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return ref;
}
