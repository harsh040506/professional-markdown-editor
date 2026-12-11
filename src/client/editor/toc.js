/**
 * Headings, the table-of-contents block ("[[toc]]") and the outline sidebar's data.
 *
 * headingsOf lists the document's headings in order. TocView draws a "[[toc]]" block as a nested list
 * of links to them; tocPlugin redraws every such block when the headings change, so the table of
 * contents is always current without being stored in the file (the file keeps only the marker, which
 * GitHub's wiki, GitLab, Obsidian plugins and most static-site generators also understand).
 */
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { schema } from "../schema.js";

const N = schema.nodes;

/**
 * The document's headings, in order, skipping empty ones. Headings inside tables, quotes, callouts and
 * collapsible sections are included (they are still headings of the document), headings inside code
 * are not (they are text).
 * @param {import("prosemirror-model").Node} doc
 * @param {number} [maxLevel]  deepest level to include (1-6)
 * @returns {{level: number, text: string, pos: number}[]}
 */
export function headingsOf(doc, maxLevel = 6) {
  const out = [];
  doc.descendants((n, pos) => {
    if (n.type === N.heading) {
      const text = n.textContent.trim();
      if (text && n.attrs.level <= maxLevel) out.push({ level: n.attrs.level, text, pos });
      return false;
    }
    return n.isBlock && !n.isTextblock;
  });
  return out;
}

// A string that changes when the headings' text, level or order change: the plugin redraws only then.
const signature = (hs) => hs.map((x) => x.level + ":" + x.text).join("\n");

/** Scrolls the editor to the heading at `pos` and puts the cursor at its start. */
export function goToHeading(view, pos) {
  const $pos = view.state.doc.resolve(Math.min(pos + 1, view.state.doc.content.size));
  view.dispatch(view.state.tr.setSelection(TextSelection.near($pos)));
  const dom = view.nodeDOM(pos);
  if (dom && dom.scrollIntoView) dom.scrollIntoView({ block: "start", behavior: "smooth" });
  view.focus();
}

// The levels a table of contents shows: from the shallowest heading in the document, three levels down,
// so a document whose top headings are "##" still gets a three-level list.
function tocHeadings(doc) {
  const all = headingsOf(doc);
  if (!all.length) return all;
  const top = Math.min(...all.map((h) => h.level));
  return all.filter((h) => h.level < top + 3).map((h) => ({ ...h, depth: h.level - top }));
}

// Draws the list into `ul`: one item per heading, indented by depth with nested lists.
function fill(root, view, headings) {
  root.textContent = "";
  const title = document.createElement("div");
  title.className = "toc-title";
  title.textContent = "Contents";
  root.appendChild(title);
  if (!headings.length) {
    const empty = document.createElement("div");
    empty.className = "toc-empty";
    empty.textContent = "Add headings and they will be listed here.";
    root.appendChild(empty);
    return;
  }
  const stack = [document.createElement("ul")];
  root.appendChild(stack[0]);
  let depth = 0;
  headings.forEach((h, i) => {
    while (depth < h.depth) {
      const ul = document.createElement("ul");
      const host = stack[stack.length - 1].lastElementChild || stack[stack.length - 1];
      host.appendChild(ul);
      stack.push(ul);
      depth++;
    }
    while (depth > h.depth) { stack.pop(); depth--; }
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "#";
    a.textContent = h.text;
    a.addEventListener("mousedown", (e) => e.preventDefault());
    // looked up again on click: positions move as the document is edited
    a.addEventListener("click", (e) => { e.preventDefault(); const now = tocHeadings(view.state.doc)[i]; if (now) goToHeading(view, now.pos); });
    li.appendChild(a);
    stack[stack.length - 1].appendChild(li);
  });
}

const views = new WeakMap(); // EditorView -> Set<TocView>

/** Node view for the toc block. Its content is drawn here, not stored, so DOM changes are ignored. */
export class TocView {
  constructor(node, view) {
    this.view = view;
    this.dom = document.createElement("nav");
    this.dom.className = "toc";
    this.dom.setAttribute("data-toc", "");
    this.dom.contentEditable = "false";
    this.dom.setAttribute("aria-label", "Table of contents");
    if (!views.has(view)) views.set(view, new Set());
    views.get(view).add(this);
    this.refresh();
  }
  refresh() { fill(this.dom, this.view, tocHeadings(this.view.state.doc)); }
  update(node) { return node.type === N.toc; }
  selectNode() { this.dom.classList.add("ProseMirror-selectednode"); }
  deselectNode() { this.dom.classList.remove("ProseMirror-selectednode"); }
  stopEvent(e) { return e.type === "click" || e.type === "mousedown" ? !!(e.target && e.target.closest && e.target.closest("a")) : false; }
  ignoreMutation() { return true; }
  destroy() { const s = views.get(this.view); if (s) s.delete(this); }
}

/** Redraws every table of contents when the headings change. */
export function tocPlugin() {
  return new Plugin({
    key: new PluginKey("toc"),
    view(view) {
      let last = signature(headingsOf(view.state.doc));
      return {
        update(view, prev) {
          if (prev.doc.eq(view.state.doc)) return;
          const set = views.get(view);
          if (!set || !set.size) { last = null; return; }
          const sig = signature(headingsOf(view.state.doc));
          if (sig === last) return;
          last = sig;
          set.forEach((t) => t.refresh());
        }
      };
    }
  });
}
