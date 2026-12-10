// Spellcheck stays off where text is not prose (PLAN.md P13.6): code blocks, inline code and
// equations. The attribute is set where the node's DOM is made (its node view, or the mark's
// HTML), never on BlockNote's DOM afterwards: ProseMirror redraws a node whose attributes change.

/** The node view's own elements (a node view object, or a bare element). */
function quiet(view: unknown): void {
  if (view instanceof HTMLElement) {
    view.spellcheck = false;
    return;
  }
  if (typeof view !== 'object' || view === null) return;
  const { dom, contentDOM } = view as { dom?: unknown; contentDOM?: unknown };
  if (dom instanceof HTMLElement) dom.spellcheck = false;
  if (contentDOM instanceof HTMLElement) contentDOM.spellcheck = false;
}

/**
 * A block spec drawn without spellcheck. BlockNote makes a block's node view from
 * `implementation.render` when the schema is created, so wrapping it is enough (`this` carries
 * the node view's context through).
 */
export function blockWithoutSpellcheck<
  S extends { implementation: { render?: (this: never, ...args: never[]) => unknown } },
>(spec: S): S {
  const render = spec.implementation.render;
  if (!render) return spec;
  return {
    ...spec,
    implementation: {
      ...spec.implementation,
      render(this: unknown, ...args: unknown[]) {
        const view = (render as (this: unknown, ...a: unknown[]) => unknown).apply(this, args);
        quiet(view);
        return view;
      },
    },
  };
}

interface Extendable {
  extend(config: { addNodeView(this: { parent?: (() => unknown) | null }): unknown }): unknown;
}

/**
 * An inline content spec drawn without spellcheck. Its TipTap node exists already (made when the
 * spec was), so the node view is wrapped by extending the node.
 */
export function inlineWithoutSpellcheck<S extends { implementation: { node: unknown } }>(
  spec: S,
): S {
  const node = (spec.implementation.node as Extendable).extend({
    addNodeView() {
      const make = this.parent?.();
      if (typeof make !== 'function') return null;
      return (...args: unknown[]) => {
        const view = (make as (...a: unknown[]) => unknown)(...args);
        quiet(view);
        return view;
      };
    },
  });
  return { ...spec, implementation: { ...spec.implementation, node } };
}

interface MarkLike<M> {
  configure(options: { HTMLAttributes: Record<string, string> }): M;
}

/** A style spec (inline code) whose mark is drawn without spellcheck. */
export function markWithoutSpellcheck<
  S extends { implementation: { mark: MarkLike<S['implementation']['mark']> } },
>(spec: S): S {
  return {
    ...spec,
    implementation: {
      ...spec.implementation,
      mark: spec.implementation.mark.configure({ HTMLAttributes: { spellcheck: 'false' } }),
    },
  };
}
