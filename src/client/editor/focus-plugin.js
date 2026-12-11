/**
 * Focus mode and typewriter scrolling.
 *
 * Focus mode: the top-level block holding the cursor gets the class "is-current", and doc.css dims every
 * other block while the editor has data-focus set (the shell sets it from the setting). The decoration
 * is always there, so turning the mode on and off is only a CSS change.
 *
 * Typewriter scrolling: while app.typewriter is true, each edit or cursor move scrolls the page so the
 * cursor's line stays a little above the middle of the window, like the paper in a typewriter. Mouse
 * clicks don't scroll (the text would jump away from the pointer), only typing and the keyboard do.
 */
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

const key = new PluginKey("focus");

// The decoration for the top-level block around the selection's head.
function currentBlock(state) {
  const $h = state.selection.$head;
  if ($h.depth < 1) {
    const n = state.selection.node || state.doc.nodeAt(state.selection.from);
    if (!n) return DecorationSet.empty;
    return DecorationSet.create(state.doc, [Decoration.node(state.selection.from, state.selection.from + n.nodeSize, { class: "is-current" })]);
  }
  const from = $h.before(1);
  return DecorationSet.create(state.doc, [Decoration.node(from, from + $h.node(1).nodeSize, { class: "is-current" })]);
}

/** @param {{typewriter?: boolean}} app */
export function focusPlugin(app) {
  return new Plugin({
    key,
    state: {
      init: (_, state) => currentBlock(state),
      apply: (tr, old, _prev, state) => (tr.docChanged || tr.selectionSet ? currentBlock(state) : old)
    },
    props: { decorations: (state) => key.getState(state) },
    view: () => ({
      update(view, prev) {
        if (!app.typewriter || !view.hasFocus()) return;
        const tr = view.state;
        if (prev.doc.eq(tr.doc) && prev.selection.eq(tr.selection)) return;
        if (view.input && view.input.lastClick && Date.now() - view.input.lastClick.time < 300) return;
        const scroller = view.dom.closest(".scroller") || document.scrollingElement;
        if (!scroller) return;
        let coords;
        try { coords = view.coordsAtPos(tr.selection.head); } catch { return; }
        const box = scroller.getBoundingClientRect();
        const target = box.top + box.height * 0.42;
        const delta = coords.top - target;
        if (Math.abs(delta) > 4) scroller.scrollBy({ top: delta, behavior: "auto" });
      }
    })
  });
}
