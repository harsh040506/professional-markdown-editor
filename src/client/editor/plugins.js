/**
 * Small behaviour plugins: placeholder text in empty blocks, a guaranteed trailing paragraph, the lock
 * (view mode) and a Markdown-aware clipboard (copy gives Markdown as plain text; pasting Markdown text
 * gives formatting).
 */
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { Slice } from "prosemirror-model";
import { schema } from "../schema.js";
import { parseMarkdown, serializeMarkdown } from "../markdown.js";
import { convertPastedMath } from "./paste-math.js";

const N = schema.nodes;

/* ---------- placeholders ---------- */
/**
 * Grey hint text in empty blocks, drawn by CSS from data-placeholder (doc.css). An empty document
 * shows the long hint; otherwise only the empty block holding the cursor gets one, so a page with
 * many blank lines is not covered in hints. Decorations only: nothing is added to the document.
 */
export function placeholderPlugin() {
  return new Plugin({
    props: {
      decorations(state) {
        const decos = [];
        const doc = state.doc;
        if (doc.childCount === 1 && doc.firstChild.isTextblock && doc.firstChild.content.size === 0) {
          decos.push(Decoration.node(0, doc.firstChild.nodeSize, { class: "is-empty", "data-placeholder": "Start writing, or type / for commands" }));
          return DecorationSet.create(doc, decos);
        }
        const { $from, empty } = state.selection;
        if (!empty) return null;
        const p = $from.parent;
        if (p.content.size !== 0) return null;
        const before = $from.before();
        if (p.type === N.paragraph && $from.depth <= 1) decos.push(Decoration.node(before, before + p.nodeSize, { class: "is-empty", "data-placeholder": "Type / for commands" }));
        else if (p.type === N.heading) decos.push(Decoration.node(before, before + p.nodeSize, { class: "is-empty", "data-placeholder": "Heading " + p.attrs.level }));
        else if (p.type === N.details_summary) decos.push(Decoration.node(before, before + p.nodeSize, { class: "is-empty", "data-placeholder": "Summary" }));
        else if (p.type === N.paragraph && $from.node($from.depth - 1).type === N.details_content) decos.push(Decoration.node(before, before + p.nodeSize, { class: "is-empty", "data-placeholder": "Hidden content" }));
        return decos.length ? DecorationSet.create(doc, decos) : null;
      }
    }
  });
}

/* ---------- always leave somewhere to type after a table, code block or equation at the end ---------- */
// After any change, makes sure the document ends with a paragraph. Without it the cursor could not get
// below a table, code block or equation at the end. Kept out of the undo history, so Undo never
// removes and re-adds it.
export function trailingParagraphPlugin() {
  return new Plugin({
    appendTransaction(trs, oldState, state) {
      if (!trs.some((t) => t.docChanged) || state.doc.attrs.mode === "text") return null;
      const last = state.doc.lastChild;
      if (last && last.type === N.paragraph) return null;
      return state.tr.insert(state.doc.content.size, N.paragraph.create()).setMeta("addToHistory", false);
    }
  });
}

/**
 * A plain-text document stays one block of text: changes that would add other blocks (an image drop,
 * leaving the text with Mod-Enter, a block shortcut) are refused, so the file saves back as text.
 */
export function textModePlugin() {
  return new Plugin({
    filterTransaction(tr, state) {
      if (!tr.docChanged || state.doc.attrs.mode !== "text") return true;
      const d = tr.doc;
      return d.childCount === 1 && !!d.firstChild.type.spec.code;
    }
  });
}

/**
 * A plain-text document: one code block holding the text (line endings as \n; the caller keeps the
 * file's own line endings and puts them back when saving).
 * @param {string} text
 * @param {string} [language]  highlight.js language, "" for none
 */
export function textDoc(text, language = "") {
  const t = String(text).replace(/\r\n?/g, "\n");
  return schema.node("doc", { mode: "text" }, [schema.nodes.code_block.create({ language }, t ? schema.text(t) : null)]);
}
// The exact text of a plain-text document (or the text of any document, one line per text block).
export function getText(doc) {
  if (doc.childCount === 1 && doc.firstChild.type.spec.code) return doc.firstChild.textContent;
  const lines = [];
  doc.descendants((n) => { if (n.isTextblock) { lines.push(n.textContent); return false; } return true; });
  return lines.join("\n");
}

/* ---------- lock (view mode) ---------- */
/**
 * While app.locked is true the document cannot change. The editor is also made non-editable
 * (editor.js), so there is no caret and no typing; this plugin is the backstop for everything that
 * dispatches changes directly: toolbar commands, node-view buttons, find and replace, undo/redo,
 * restoring a draft or version. Transactions that only move the selection or fold sections still pass.
 *
 * `lockBypass` (a transaction meta) lets the app itself prepare a freshly loaded document, e.g.
 * repairing uneven table rows in createState, while locked.
 */
export function lockPlugin(app) {
  return new Plugin({
    filterTransaction(tr) {
      if (!app.locked || !tr.docChanged) return true;
      const root = tr.getMeta("appendedTransaction");
      return !!(tr.getMeta("lockBypass") || (root && root.getMeta("lockBypass")));
    }
  });
}

/* ---------- clipboard: copy writes Markdown as plain text; pasting Markdown text parses it ---------- */
/**
 * Heuristic: does pasted plain text contain Markdown syntax worth parsing (headings, list markers,
 * quotes, fences, tables, **bold**, `code`, [links](…), $math$, <details>)? Plain prose pastes as
 * typed text, so a sentence with an asterisk is not reinterpreted.
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeMarkdown(text) {
  return /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|\$\$|\|.*\|)|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\$[^$\s][^$]*\$|<details/.test(text);
}
/**
 * Clipboard integration:
 *   copy                 plain-text flavour = the selection as Markdown (so pasting into a text
 *                        editor, chat or issue tracker keeps the formatting); HTML flavour unchanged
 *   paste plain text     parsed as Markdown when it looks like Markdown and the cursor is not in code;
 *                        a single paragraph is pasted inline into the current paragraph
 *   paste from VS Code   VS Code puts styled HTML of the *source* on the clipboard; the plain Markdown
 *                        text is used instead, otherwise a .md file would paste as a code block
 *   paste HTML           <style>/<script> elements are dropped first; the schema's parseDOM rules
 *                        then discard any other markup they do not know
 *   paste web math       in HTML from outside the editor, formulas shown as text ("$x^2$", "\(…\)")
 *                        become equations (paste-math.js); rendered KaTeX/MathML is read by the schema
 */
export function clipboardPlugin() {
  // Set by transformPastedHTML for the paste being parsed: true when the HTML came from outside the
  // editor. ProseMirror calls transformPasted right after, in the same parse, which reads and resets
  // it. Text pastes and drags inside the editor never set it, so they are never converted.
  let foreignHtml = false;
  return new Plugin({
    key: new PluginKey("clipboard"),
    props: {
      clipboardTextSerializer(slice) {
        try {
          const doc = schema.topNodeType.createAndFill(null, slice.content.firstChild && slice.content.firstChild.isInline ? N.paragraph.create(null, slice.content) : slice.content);
          if (doc) return serializeMarkdown(doc).replace(/\n$/, "");
        } catch { /* fall back */ }
        return slice.content.textBetween(0, slice.content.size, "\n\n");
      },
      clipboardTextParser(text, $context, plain) {
        if ($context.parent.type.spec.code || plain) return null;
        if (!looksLikeMarkdown(text)) return null;
        const doc = parseMarkdown(text.replace(/\r\n?/g, "\n"));
        // a single paragraph pastes inline
        if (doc.childCount === 1 && doc.firstChild.type === N.paragraph) return new Slice(doc.firstChild.content, 0, 0);
        return new Slice(doc.content, 0, 0);
      },
      handlePaste(view, event) {
        const text = event.clipboardData && event.clipboardData.getData("text/plain");
        const html = event.clipboardData && event.clipboardData.getData("text/html");
        // VS Code and similar put Markdown in text and a code-styled copy in html: prefer the Markdown
        if (text && html && /vscode|monaco/i.test(html) && looksLikeMarkdown(text) && !view.state.selection.$from.parent.type.spec.code) {
          const doc = parseMarkdown(text);
          view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 0, 0)).scrollIntoView());
          return true;
        }
        return false;
      },
      transformPastedHTML(html) {
        // ProseMirror marks HTML it copied itself with data-pm-slice
        foreignHtml = !/data-pm-slice/.test(html);
        // drop styling that would sneak in from web pages
        return html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "");
      },
      transformPasted(slice, view, asText) {
        const convert = foreignHtml && !asText && !view.state.selection.$from.parent.type.spec.code;
        foreignHtml = false;
        return convert ? convertPastedMath(slice, schema) : slice;
      }
    }
  });
}

