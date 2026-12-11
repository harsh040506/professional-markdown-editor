/**
 * The outline sidebar: the document's headings beside the page, with the section the cursor is in
 * marked. Clicking a heading moves there. It follows the document as it is edited (redrawn at most a few
 * times a second) and is hidden on narrow windows, where the document menu still lists the outline.
 */
import { h, svg, debounce } from "../ui/dom.js";
import { headingsOf, goToHeading } from "../editor/toc.js";

/**
 * @param {{getView: () => import("prosemirror-view").EditorView, onClose: () => void}} opts
 * @returns {{el: HTMLElement, refresh(): void, mark(): void, setOpen(open: boolean): void}}
 */
export function createOutline({ getView, onClose }) {
  const list = h("nav", { class: "outline-list", "aria-label": "Outline" });
  const close = h("button", { class: "tb-btn outline-close", type: "button", "aria-label": "Hide outline", "data-tip": "Hide outline" }, svg("Close", 14));
  close.addEventListener("click", onClose);
  const el = h("aside", { class: "outline-panel", id: "outline", hidden: "" },
    h("div", { class: "outline-head" }, h("span", null, "Outline"), close), list);
  let open = false, items = [], sig = "";

  function draw() {
    const view = getView();
    if (!open || !view) return;
    const hs = headingsOf(view.state.doc);
    const next = hs.map((x) => x.level + ":" + x.text).join("\n");
    items = hs;
    if (next !== sig) {
      sig = next;
      list.replaceChildren();
      if (!hs.length) list.append(h("div", { class: "outline-empty" }, "Headings you add are listed here."));
      const top = hs.length ? Math.min(...hs.map((x) => x.level)) : 1;
      hs.forEach((x, i) => {
        const a = h("a", { href: "#", class: "outline-row", style: "--depth:" + Math.min(x.level - top, 4), title: x.text }, x.text);
        a.addEventListener("mousedown", (e) => e.preventDefault());
        a.addEventListener("click", (e) => { e.preventDefault(); const now = items[i]; if (now) goToHeading(getView(), now.pos); });
        list.append(a);
      });
    }
    mark();
  }
  // Marks the heading of the section that holds the cursor: the last heading before it.
  function mark() {
    const view = getView();
    if (!open || !view) return;
    const at = view.state.selection.from;
    let cur = -1;
    items.forEach((x, i) => { if (x.pos <= at) cur = i; });
    [...list.children].forEach((row, i) => row.classList.toggle("is-current", i === cur));
    const row = list.children[cur];
    if (row && row.scrollIntoViewIfNeeded) row.scrollIntoViewIfNeeded(false);
  }
  const refresh = debounce(draw, 250);
  return {
    el,
    refresh,
    mark,
    setOpen(v) { open = !!v; el.hidden = !open; document.body.classList.toggle("has-outline", open); if (open) { sig = ""; draw(); } }
  };
}
