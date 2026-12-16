/**
 * App shell: toolbar, document lifecycle (open, save, drafts, versions), settings, menus, drag and
 * drop, the context menu and start-up.
 *
 * State lives in three module-level objects:
 *   settings  editor preferences (theme, fonts, page width, spell check), kept in localStorage
 *   doc       the open document's identity and save state (see the field comments below)
 *   app       the command object shared with the editor plugins and dialogs: app.save(), app.openPath(),
 *             app.editLink() …
 * Documents live in storage/store.js: the browser library by default, or a folder on this computer.
 *
 * Document lifecycle and data-safety rules:
 *   - Every change is kept as a browser draft ~600 ms after typing stops (storeDraft), so closing the
 *     tab or a crash loses nothing. Opening the file again offers to restore it.
 *   - "dirty" is set at once on any change and confirmed (by comparing the Markdown with the saved
 *     text) after a pause, because serializing a large document on every keystroke is too slow.
 *   - Saves send the file's mtime from when it was loaded; storage answers 409 if the file changed
 *     since (another tab, or another program in folder mode), and the user chooses whether to
 *     overwrite. The replaced text is kept as a version either way (Version history…).
 *   - Leaving a file with unsaved changes asks first; untitled drafts never ask (they stay as drafts).
 *   - The lock (app.locked, kept in settings) makes the document read-only: the editor is not editable
 *     and lockPlugin refuses every document change. Loading a document is not a change, so opening,
 *     saving and exporting work while locked. Code that edits outside the editor's own checks calls
 *     refuseWhenLocked(), or marks its transaction lockBypass when it must go through (Save As image links).
 */
import { TextSelection, NodeSelection, AllSelection } from "prosemirror-state";
import { undo, redo, undoDepth, redoDepth } from "prosemirror-history";
import { h, svg, $, debounce, load, save as saveLocal, keys as localKeys, MOD } from "../ui/dom.js";
import { menuFromButton, toast, confirmDialog, promptDialog, closeAllPopovers, openPopover, buildMenu, dialogOpen } from "../ui/overlay.js";
import { createEditor, createState, getMarkdown, getText, textDoc } from "../editor/editor.js";
import { formatOf, languageOf, stripKnownExt, isOpenable, isEditable, extOf, ACCEPT, FORMATS } from "../../shared/formats.js";
import { notebookToMarkdown, tableToMarkdown, codeToMarkdown } from "../../shared/convert.js";
import { DOMParser as PMDOMParser } from "prosemirror-model";
import { convertPastedMath } from "../editor/paste-math.js";
import { detailsKey } from "../editor/details-plugin.js";
import { insertItems, TURN_INTO, turnIntoRun } from "../editor/blocks.js";
import * as C from "../editor/commands.js";
import { schema } from "../schema.js";
import { store } from "../storage/store.js";
import { FolderBackend } from "../storage/folder.js";
import { LibraryBackend } from "../storage/library.js";
import { setCurrentFile, dirname, joinPath, isSafeHref } from "./paths.js";
import { forgetAssets, loadLocalImage, isDirectSrc } from "./assets.js";
import { openFileBrowser } from "./files.js";
import { openExportDialog, exportMarkdown } from "./exporter.js";
import { openLinkEditor, showShortcuts, imageFromFile } from "./dialogs.js";
import { openHistory } from "./history.js";
import { looksLikeMarkdown } from "../editor/plugins.js";
import { parseMarkdown, serializeMarkdown } from "../markdown.js";
import { Slice } from "prosemirror-model";
import { SAMPLE, SAMPLE_NAME } from "./sample.js";
import { checkDocPath, MAX_FILE, samePathIgnoringCase, freePath } from "../storage/common.js";
import { getMeta, setMeta } from "../storage/idb.js";
import { frontMatterFields } from "../../shared/md.js";
import { openFind } from "../editor/find-plugin.js";
import { createOutline } from "./outline.js";
import { redrawDiagrams } from "../editor/nodeviews.js";
import { createSync } from "../sync/sync.js";
import { openSyncDialog, summary as syncSummary } from "./sync-panel.js";
import { openClaudeDialog } from "./claude-panel.js";

const N = schema.nodes;
const REPO_URL = "https://github.com/harsh040506/professional-markdown-editor";
/* global __APP_VERSION__ */
const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev"; // filled in from package.json by the build

// Editor preferences. Defaults first, then whatever was saved, so new settings get a default.
// headingNames: an untitled document that was never given a name shows (and is saved under) its first heading.
// focus: dim everything but the block being written; typewriter: keep the cursor's line mid-window;
// outline: show the outline sidebar.
const settings = Object.assign({ theme: "system", headingFont: "serif", textFont: "sans", wide: false, spellcheck: true, locked: false, headingNames: true, focus: false, typewriter: false, outline: false }, load("settings", {}));
function saveSettings() { saveLocal("settings", settings); }

const doc = {
  path: null,          // path in the current storage, or null for an untitled/local doc
  name: "Untitled.md", // file name: the last part of path, or the untitled document's own name
  named: false,        // an untitled document the user named (Rename, or a file opened from the computer)
  mode: "markdown",    // "markdown", "text" (a plain-text file, saved as typed) or "view" (read-only page)
  format: "markdown",  // format id from shared/formats.js
  eol: "\n",           // a plain-text file's line endings, put back on save
  viewSource: null,    // a view's original file text (what counts as "saved" for it)
  handle: null,        // the file on this computer it was opened from (Chromium), so Save writes back to it
  mtime: null,         // storage mtime when loaded (conflict check)
  savedMarkdown: "",   // what is stored, as the editor would write it (the baseline for "dirty")
  dirty: false         // the editor's Markdown differs from savedMarkdown
};

// The one EditorView for the page's lifetime (documents are swapped by replacing its state).
let view = null;
// Bumped whenever another document is loaded, so slow work (a save, a file read) that finishes after
// the user moved on can tell that the open document is no longer the one it started with.
let docGen = 0;
let outsideToast = null; // see dismissOutsideToast
let syncing = false; // one "Syncing…" message at a time, however often Sync now is pressed
const app = {};
// Lock ("view mode"): while true the document is read-only. Kept in settings, so a reload stays locked.
// Read by the editor (editor.js: the editable prop, plugins.js: lockPlugin) and set only by setLocked.
app.locked = !!settings.locked;

/* ---------- theme ---------- */
// "system" follows the OS setting live. The theme is set as data-theme on <html>; tokens.css does the rest.
// public/index.html applies the saved theme before the first paint, so there is no flash.
// Diagrams are drawn in the theme's colours, so they are redrawn when the effective theme changes.
const mq = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = settings.theme === "system" ? (mq.matches ? "dark" : "light") : settings.theme;
  const changed = document.documentElement.dataset.theme !== t;
  document.documentElement.dataset.theme = t;
  if (changed && view) redrawDiagrams();
}
mq.addEventListener("change", applyTheme);

// Applies the document-related settings to the page and the editor.
function applyDocSettings() {
  const page = $("#page");
  page.classList.toggle("is-wide", !!settings.wide);
  view.dom.dataset.headingFont = settings.headingFont;
  view.dom.dataset.textFont = settings.textFont;
  view.dom.setAttribute("spellcheck", String(!!settings.spellcheck));
  view.dom.toggleAttribute("data-focus", !!settings.focus);
  app.typewriter = !!settings.typewriter; // read by editor/focus-plugin.js
  updateLarge();
}
// On very long documents (1500+ top-level blocks) data-large turns on content-visibility: auto for each
// block (ui.css), so the browser skips layout and painting of blocks far off screen.
function updateLarge() { view.dom.toggleAttribute("data-large", view.state.doc.childCount > 1500); }

/* ---------- title ---------- */
// The file name is the document's identity: a saved document is shown under its file name, whatever its
// first heading says. Only an untitled document that was never named takes its title from its content
// (front matter "title:", else the first heading), and only while the headingNames setting is on.
const stripExt = (name) => stripKnownExt(name);
// The title written by the document itself: front matter "title:", else its first heading, else "".
function contentTitle() {
  const d = view.state.doc;
  let first = d.firstChild;
  if (first && first.type === N.front_matter) {
    const t = frontMatterFields(first.textContent).title;
    if (t && t.trim()) return t.trim();
    first = d.childCount > 1 ? d.child(1) : null;
  }
  if (first && first.type === N.heading && first.textContent.trim()) return first.textContent.trim();
  return "";
}
function docTitle() {
  if (doc.path) return stripExt(doc.path.split("/").pop());
  if (doc.named) return stripExt(doc.name);
  return (settings.headingNames && contentTitle()) || "Untitled";
}
// What Save writes: the Markdown, a plain-text file's exact text (with its own line endings), or for a
// read-only view the file as it was opened.
function docText() {
  if (doc.mode === "text") { const t = getText(view.state.doc); return doc.eol === "\n" ? t : t.replace(/\n/g, doc.eol); }
  if (doc.mode === "view") return doc.viewSource;
  return getMarkdown(view);
}
// A stored text (a draft or a version) as document content of the open document's kind.
const contentFor = (text) => (doc.mode === "text" ? textDoc(text, languageOf(doc.name)).content : parseMarkdown(text).content);
// Characters that are invalid in file names on some system are replaced, and the length kept sensible.
const safeBase = (t) => t.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 80) || "Untitled";
// Base name for downloads, exports and the first Save: the file name without its extension.
function fileBase() { return safeBase(docTitle()); }
// Updates the toolbar title, the tab title ("• " marks unsaved changes) and the save-state label.
function refreshTitle() {
  const t = docTitle() || "Untitled";
  $("#doc-title-text").textContent = t;
  document.title = (doc.dirty ? "• " : "") + t + " — Professional Markdown Editor";
  const st = $("#save-state");
  if (doc.mode === "view") { st.textContent = "Read only"; st.dataset.state = "saved"; st.dataset.tip = "A read-only page. Convert it to Markdown from the document menu to edit."; }
  else if (doc.handle && !doc.path) {
    st.textContent = doc.dirty ? "Unsaved changes" : "Saved"; st.dataset.state = doc.dirty ? "dirty" : "saved";
    st.dataset.tip = doc.dirty ? "Press " + MOD + "+S to save " + doc.handle.name + " on your computer" : "Saved to " + doc.handle.name + " on your computer";
  } else {
    if (!doc.path) { st.textContent = doc.dirty ? "Draft" : ""; st.dataset.state = doc.dirty ? "draft" : ""; }
    else { st.textContent = doc.dirty ? "Unsaved changes" : "Saved"; st.dataset.state = doc.dirty ? "dirty" : "saved"; }
    st.dataset.tip = doc.path ? (doc.dirty ? "Press " + MOD + "+S to save " + doc.path : "Saved to " + doc.path) : "Kept in this browser until you save it as a file";
  }
  // the name is the file name; when the document's own title differs, the tooltip shows it
  const inner = doc.mode === "markdown" ? contentTitle() : "";
  $("#doc-title").dataset.tip = inner && inner !== t ? "Title: " + inner : "Document, outline and files";
}

/* ---------- drafts: every change is kept in the browser, so nothing is lost ---------- */
// One draft per file path (plus one for the untitled document), in localStorage under "mde:draft:…".
// Holds the Markdown, when it was stored, and the file's mtime it was based on. Paths are per storage, so
// a folder's "notes.md" and the library's "notes.md" have separate drafts.
const draftKey = () => "draft:" + (doc.path ? store.id + ":" + doc.path : "untitled");
// The untitled document's draft also keeps the name the user gave it, so a reload does not lose it; a
// named untitled document is kept even when it has no unsaved text yet.
// Writes (or clears) the open document's draft now. If the browser refuses to keep it (storage full or
// blocked, or the document is larger than localStorage allows), the user is told once per visit, since
// they would otherwise believe their unsaved changes are safe.
let draftWarned = false;
function writeDraft(markdown) {
  if (!view) return;
  if (doc.mode === "view") return;
  const keep = doc.dirty || (!doc.path && (doc.named || !!doc.handle));
  const rec = keep ? { markdown: markdown != null ? markdown : docText(), at: Date.now(), base: doc.mtime } : null;
  if (rec && !doc.path && doc.named) { rec.name = doc.name; rec.named = true; }
  // a file opened from this computer: its handle is kept in the browser database (rememberHandle), and
  // `clean` says whether the draft is the file's own text
  if (rec && doc.handle) { rec.handle = true; rec.clean = !doc.dirty; }
  const ok = saveLocal(draftKey(), rec);
  if (!ok && doc.dirty && !draftWarned) {
    draftWarned = true;
    toast("This browser cannot keep a draft of this document (storage is full or blocked). Save it with " + MOD + "+S, or Download as Markdown, so changes are not lost.", { kind: "error", timeout: 10000 });
  }
}
const storeDraft = debounce(() => writeDraft(), 600);
// Brings the dirty flag and the draft up to date at once, skipping the debounce. Runs when the tab is
// hidden or closed (pagehide), before an update reload and after an unexpected error, so the last
// seconds of typing are never lost.
function flushDraft() {
  if (!view) return;
  try {
    checkDirty.cancel(); storeDraft.cancel();
    const md = docText();
    const dirty = md !== doc.savedMarkdown;
    if (dirty !== doc.dirty) { doc.dirty = dirty; refreshTitle(); }
    writeDraft(md);
  } catch (e) { console.error("Could not keep the draft", e); }
}

// Word count and reading time (230 words per minute) in the corner; with text selected, "12 of 1,240
// words". Words are runs of letters/digits in any script, so the count works for non-English text too.
const countWords = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length;
const updateCount = debounce(() => {
  if (!view) return;
  const { doc: d, selection: sel } = view.state;
  const text = d.textBetween(0, d.content.size, " ", " ");
  const words = countWords(text);
  const picked = sel.empty ? "" : d.textBetween(sel.from, sel.to, " ", " ");
  const el = $("#word-count");
  el.textContent = (picked ? countWords(picked).toLocaleString() + " of " : "") + words.toLocaleString() + (words === 1 ? " word" : " words");
  el.dataset.tip = Math.max(1, Math.round(words / 230)) + " min read · " + text.length.toLocaleString() + " characters" + (picked ? " · " + picked.length.toLocaleString() + " selected" : "");
}, 400);

// Comparing the whole document with the saved text is too slow per keystroke on big files:
// mark dirty at once, then confirm after a pause in typing.
const checkDirty = debounce(() => {
  const dirty = docText() !== doc.savedMarkdown;
  if (dirty !== doc.dirty) { doc.dirty = dirty; refreshTitle(); }
  storeDraft();
}, 700);
// Called by the editor (editor.js dispatchTransaction) after every document change.
app.onDocChange = () => {
  if (!doc.dirty) { doc.dirty = true; refreshTitle(); }
  checkDirty();
  if (view.state.doc.childCount > 1400 && view.state.doc.childCount < 1600) updateLarge();
  updateCount();
  updateUndo();
  outline.refresh();
};
// Called after every selection change: the word count shows how much is selected.
app.onSelectionChange = () => { updateCount(); outline.mark(); };

// Enables or disables the toolbar's undo/redo buttons.
function updateUndo() {
  $("#btn-undo").disabled = app.locked || !undoDepth(view.state);
  $("#btn-redo").disabled = app.locked || !redoDepth(view.state);
}

/* ---------- lock (view mode) ---------- */
// Locking makes the document read-only: no caret or typing (contenteditable off), no editing buttons,
// and the editor refuses any change that still gets through (lockPlugin). Reading tools keep working:
// scrolling, selecting and copying, search, folding sections, "Show code" on diagrams, following links,
// saving, exports, theme and fonts. The state is remembered across reloads.
function applyLock() {
  const on = app.locked;
  view.setProps({ editable: () => !app.locked }); // re-reads the editable prop
  document.body.classList.toggle("is-locked", on);
  $("#page").classList.toggle("is-locked", on);
  for (const b of document.querySelectorAll("#toolbar .edit-only")) b.disabled = on;
  const lock = $("#btn-lock");
  lock.classList.toggle("is-on", on);
  lock.classList.toggle("has-label", on);
  lock.setAttribute("aria-pressed", String(on));
  lock.dataset.tip = on ? "Unlock to edit" : "Lock (view only)";
  lock.setAttribute("aria-label", lock.dataset.tip);
  lock.replaceChildren(svg(on ? "Lock" : "Unlock", 16), ...(on ? [h("span", null, "View only")] : []));
  updateUndo();
}
// A read-only view (notebook, table, data or code file) is always locked; settings.locked is the
// user's own choice for everything else.
function syncLock() {
  const want = !!settings.locked || doc.mode === "view";
  if (want !== app.locked) { app.locked = want; applyLock(); }
}
app.setLocked = async (on) => {
  on = !!on;
  if (!on && doc.mode === "view") { viewOnlyNotice(); return; }
  if (on === app.locked) return;
  if (on) {
    // An open equation editor lives in the document; let it save its text before the document locks
    const a = document.activeElement;
    if (a && a.closest && a.closest(".math-block-editor")) { a.blur(); await new Promise((r) => setTimeout(r, 20)); }
    closeAllPopovers("lock");
  }
  app.locked = on;
  settings.locked = on; saveSettings();
  applyLock();
  if (!on) view.focus();
  toast(on ? "Locked: the document is view only." : "Unlocked: you can edit again.", { timeout: 1800 });
};
app.toggleLock = () => app.setLocked(!app.locked);
// Edits made from places that sit outside the editor's own checks say why nothing happened.
const refuseWhenLocked = () => { if (!app.locked) return false; toast("The document is locked. Unlock it to make changes.", { timeout: 2500 }); return true; };

/* ---------- loading documents ---------- */
/**
 * Loads a document into the editor (new state: fresh undo history, plugins and node views).
 *
 * @param {string} markdown  the text to edit
 * @param {{path?: string|null, name?: string, mtime?: number|null, savedMarkdown?: string|null}} meta
 *        savedMarkdown: what counts as "saved". null means "the text just loaded", normalised through
 *        the editor (parse + serialize) so a file that the editor would write slightly differently does
 *        not appear modified the moment it is opened. "" makes an untitled draft count as unsaved.
 */
function setDocument(markdown, meta) {
  docGen++;
  dismissOutsideToast(); // a question about the previous document's file no longer applies
  Object.assign(doc, { path: null, name: "Untitled.md", named: false, mtime: null, mode: "markdown", format: "markdown", eol: "\n", viewSource: null, handle: null }, meta);
  setCurrentFile(doc.path);
  doc.savedMarkdown = meta.savedMarkdown != null ? meta.savedMarkdown : markdown;
  closeAllPopovers("doc");
  view.updateState(createState(markdown, app, { mode: doc.mode === "text" ? "text" : "markdown", language: doc.mode === "text" ? languageOf(doc.name) : "" }));
  view.dom.dataset.mode = doc.mode;
  view.dom.dataset.format = doc.format;
  syncLock();
  applyDocSettings();
  // normalise: what the editor would save is the baseline for "unsaved changes"
  const normal = docText();
  if (meta.savedMarkdown == null) doc.savedMarkdown = normal;
  doc.dirty = normal !== doc.savedMarkdown;
  refreshTitle(); updateCount(); updateUndo();
  saveLocal("last", { path: doc.path, store: store.id });
  if (doc.path) rememberRecent(doc.path);
  outline.refresh();
  $("#scroller").scrollTop = 0;
  view.focus();
  view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)).setMeta("pointer", true));
}

// Asks before leaving a file with unsaved changes. Resolves true when it is fine to continue.
async function confirmDiscard() {
  if (!doc.dirty) return true;
  if (!doc.path && !doc.handle) return true; // untitled drafts stay in the browser
  return confirmDialog({ title: "Discard unsaved changes?", message: "“" + (doc.path || doc.name) + "” has changes that are not saved. They are kept as a draft in this browser.", confirm: "Discard", danger: true });
}

/**
 * Opens a document from the current storage. If a browser draft of it differs from what is stored,
 * a toast offers to restore it (the draft is applied as a change, so it is marked unsaved).
 * Errors (missing file, storage unavailable) are shown as a toast and leave the current document open.
 * @param {string} path  relative to the storage root
 * @param {{skipConfirm?: boolean}} [options]  skip the unsaved-changes question (used at start-up)
 */
app.openPath = async (path, { skipConfirm = false } = {}) => {
  if (!skipConfirm && !(await confirmDiscard())) return;
  const gen = docGen;
  try {
    const f = await store.read(path);
    if (gen !== docGen) return; // another document was opened while this one was being read
    if (f.content.length > MAX_FILE) throw Object.assign(new Error("the file is too large to edit here (over 50 MB)"), { status: 413 });
    const draft = load("draft:" + store.id + ":" + path, null);
    if (!openContent(f.content, { path: f.path, name: f.path.split("/").pop(), mtime: f.mtime })) return;
    if (doc.mode !== "view" && draft && draft.markdown && draft.markdown !== doc.savedMarkdown) {
      const opened = docGen;
      const changedSince = draft.base != null && f.mtime != null && draft.base !== f.mtime;
      toast("You have unsaved changes from " + new Date(draft.at).toLocaleString() + "." + (changedSince ? " The file has been saved since then." : ""), {
        timeout: 15000, action: { label: "Restore", run: () => {
          if (opened !== docGen) return; // the user has moved to another document meanwhile
          if (refuseWhenLocked()) return;
          // as one undoable change on top of the file, so Undo shows the saved text again
          replaceDocument(contentFor(draft.markdown));
        } }
      });
    }
  } catch (e) { toast("Could not open " + path + ": " + e.message, { kind: "error", timeout: 6000 }); }
};

/**
 * Shows a file's text in the way its type calls for (shared/formats.js): Markdown and plain text for
 * editing, notebooks, tables, data and code as a read-only page, and a web page converted to a new
 * Markdown document. Returns false when the file could not be shown (the current document stays).
 * @param {string} text
 * @param {{path?: string|null, name: string, mtime?: number|null, handle?: FileSystemFileHandle|null, named?: boolean}} meta
 */
function openContent(text, meta) {
  const fmt = formatOf(meta.name) || FORMATS[0];
  const base = { path: meta.path || null, name: meta.name, mtime: meta.mtime ?? null, handle: meta.handle || null, named: !!meta.named, format: fmt.id };
  if (fmt.mode === "convert") {
    let md;
    try { md = htmlToMarkdown(text); } catch (e) { toast("Could not convert “" + meta.name + "”: " + e.message, { kind: "error", timeout: 6000 }); return false; }
    setDocument(md, { name: stripKnownExt(meta.name) + ".md", named: true, savedMarkdown: "" });
    storeDraft();
    toast("Converted “" + meta.name + "” to Markdown. Save it to keep it.", { kind: "success", timeout: 6000 });
    return true;
  }
  if (fmt.mode === "view") {
    let md;
    try { md = viewMarkdown(fmt, meta.name, text); } catch (e) { toast("Could not show “" + meta.name + "”: " + e.message, { kind: "error", timeout: 6000 }); return false; }
    setDocument(md, { ...base, mode: "view", viewSource: text, savedMarkdown: text });
    viewOnlyNotice();
    return true;
  }
  if (fmt.mode === "text") {
    setDocument(text, { ...base, mode: "text", eol: /\r\n/.test(text) ? "\r\n" : "\n", savedMarkdown: null });
    return true;
  }
  setDocument(text, { ...base, savedMarkdown: null });
  return true;
}
// The read-only page for a notebook, table, data or code file, as Markdown.
function viewMarkdown(fmt, name, text) {
  if (fmt.id === "notebook") return notebookToMarkdown(text, { code: settings.nbCode !== false, outputs: settings.nbOutputs !== false }).markdown;
  if (fmt.id === "table") return tableToMarkdown(text, /\.tsv$/i.test(name) ? "\t" : ",").markdown;
  return codeToMarkdown(text, languageOf(name));
}
// A web page as Markdown, through the same rules that clean pasted HTML: scripts, styles and frames are
// dropped and the schema keeps only what it knows. DOMParser builds an inert document (nothing runs or loads).
function htmlToMarkdown(html) {
  const d = new DOMParser().parseFromString(html, "text/html");
  d.querySelectorAll("script, style, noscript, template, iframe, object, embed, link, meta").forEach((e) => e.remove());
  const node = PMDOMParser.fromSchema(schema).parse(d.body);
  const slice = convertPastedMath(new Slice(node.content, 0, 0), schema);
  return serializeMarkdown(schema.topNodeType.createAndFill(null, slice.content) || node);
}
// Said each time a read-only view opens, and when someone tries to edit or save one.
function viewOnlyNotice() {
  const kind = (FORMATS.find((f) => f.id === doc.format) || {}).label || "This file";
  toast(kind + " files open as a read-only page. Export it, or convert it to Markdown to edit.", { timeout: 7000, action: { label: "Convert to Markdown", run: () => app.convertToMarkdown() } });
}

// Opens text that did not come from storage (a dropped or picked local file). With a file handle
// (Chromium), Save writes back to that file; without one, Save asks where to put it.
app.openText = async (text, name, handle = null, mtime = null) => {
  if (!(await confirmDiscard())) return;
  if (!openContent(text, { name: name || "Untitled.md", named: !!name, handle, mtime })) return;
  if (doc.mode === "view") return;
  if (handle) { rememberHandle(handle); writeDraft(); return; }
  doc.dirty = true; refreshTitle(); storeDraft();
};
// "Convert to Markdown": the open view or plain-text file becomes a new, unsaved Markdown document named
// after it. The original file is left as it is.
app.convertToMarkdown = async () => {
  if (doc.mode === "markdown") return;
  const md = doc.mode === "view" ? getMarkdown(view) : getText(view.state.doc);
  const name = stripKnownExt(doc.name) + ".md";
  if (doc.mode === "text" && !(await confirmDiscard())) return;
  setDocument(md, { name, named: true, savedMarkdown: "" });
  storeDraft();
  toast("Converted to Markdown as “" + name + "”. Save it to keep it.", { kind: "success", timeout: 6000 });
};

// The notebook view's two options (code cells, outputs) apply to the open notebook at once and are
// remembered for the next one; they also shape Convert to Markdown and every export.
app.setNotebookOption = (key) => {
  settings[key] = settings[key] === false; saveSettings();
  if (doc.format !== "notebook" || doc.mode !== "view") return;
  const keep = { path: doc.path, name: doc.name, mtime: doc.mtime, handle: doc.handle, named: doc.named };
  const top = $("#scroller").scrollTop;
  try { setDocument(viewMarkdown(FORMATS.find((f) => f.id === "notebook"), doc.name, doc.viewSource), { ...keep, format: "notebook", mode: "view", viewSource: doc.viewSource, savedMarkdown: doc.viewSource }); } catch (e) { toast(e.message, { kind: "error" }); }
  $("#scroller").scrollTop = top;
};

// Starts an empty untitled document.
app.newDoc = async () => {
  if (!(await confirmDiscard())) return;
  setDocument("", { path: null, name: "Untitled.md", savedMarkdown: "" });
};

/* ---------- saving ---------- */
/**
 * Saves the document to the current storage. Resolves true when the text was written.
 *   - untitled: asks for a name (saveAs)
 *   - 409 (the file changed since it was opened, or the name is taken): asks whether to overwrite
 *   - any other failure (storage full, folder access withdrawn): says why; the draft stays in the browser,
 *     and Export → Markdown always works as a fallback
 * @param {{force?: boolean}} [opts]  force: overwrite even if the file changed since it was opened
 */
// Saves are serialised: pressing Mod-S again while a save is running waits for it and then saves only if
// there is something new. Two overlapping writes would otherwise both send the old mtime, and the second
// would report a false "File changed" conflict.
let saving = null;
app.save = async (opts = {}) => {
  if (doc.mode === "view") { viewOnlyNotice(); return false; }
  if (!doc.path && doc.handle) {
    while (saving) { await saving; if (!doc.handle || (!doc.dirty && !opts.force)) return; }
    saving = writeHandle(opts).finally(() => { saving = null; });
    return saving;
  }
  if (!doc.path) return app.saveAs();
  while (saving) {
    await saving;
    if (!doc.path || (!doc.dirty && !opts.force)) return;
  }
  saving = writeDoc(opts).finally(() => { saving = null; });
  return saving;
};

/* ---------- files opened from this computer (Chromium keeps a handle, so Save writes back) ---------- */
// The handle is kept in the browser database, so after a reload the untitled draft of that file can
// still be saved back to it (the browser asks for permission again).
function rememberHandle(handle) { setMeta("openfile", handle).catch(() => {}); }
// Writes the document back to the file it was opened from. Like a save to storage, it checks that the
// file was not changed by another program since it was opened, and asks before overwriting.
async function writeHandle(opts) {
  const handle = doc.handle, gen = docGen, text = docText();
  const t = toast("Saving…", { kind: "busy", timeout: 0 });
  try {
    if ((await handle.queryPermission({ mode: "readwrite" })) !== "granted" && (await handle.requestPermission({ mode: "readwrite" })) !== "granted") {
      throw Object.assign(new Error("the browser was not allowed to write to " + handle.name), { status: 403 });
    }
    const before = await handle.getFile();
    if (!opts.force && doc.mtime != null && before.lastModified !== doc.mtime) {
      t.dismiss();
      const ok = await confirmDialog({ title: "File changed", message: "“" + handle.name + "” was changed on your computer after you opened it. Overwrite it with your version?", confirm: "Overwrite", danger: true });
      if (ok && gen === docGen) return writeHandle({ force: true });
      return false;
    }
    const w = await handle.createWritable();
    await w.write(text);
    await w.close();
    const after = await handle.getFile();
    if (gen !== docGen || doc.handle !== handle) { t.update("Saved " + handle.name, "success", 1600); return true; }
    doc.mtime = after.lastModified; doc.savedMarkdown = text;
    dismissOutsideToast(); // the file now holds this text, so the question about it is settled
    doc.dirty = docText() !== text;
    writeDraft();
    refreshTitle();
    t.update("Saved " + handle.name + " on your computer", "success", 1800);
    return true;
  } catch (e) {
    console.error("Save failed", e);
    t.update("Could not save to " + handle.name + ": " + e.message + ". Your changes are kept as a draft in this browser; Save as… stores a copy here.", "error", 10000);
    return false;
  }
}
async function writeDoc(opts) {
  const md = docText();
  const gen = docGen, path = doc.path;
  const t = toast("Saving…", { kind: "busy", timeout: 0 });
  try {
    const r = await store.write(path, md, doc.mtime, !!opts.force);
    if (gen !== docGen || path !== doc.path) { t.update("Saved " + path, "success", 1600); return true; } // the user moved on meanwhile
    doc.mtime = r.mtime; doc.savedMarkdown = md;
    dismissOutsideToast(); // the file now holds this text, so the question about it is settled
    // typing that happened while the file was written is still unsaved, and stays in the draft
    doc.dirty = docText() !== md;
    writeDraft();
    saveLocal("last", { path, store: store.id }); // so a reload reopens this document
    filesChannel && filesChannel.postMessage({ type: "saved", store: store.id, path, mtime: r.mtime });
    refreshTitle();
    t.update("Saved " + path, "success", 1600);
    store.requestPersistence();
    return true;
  } catch (e) {
    if (e.status === 409 && gen === docGen) {
      t.dismiss();
      const taken = doc.mtime == null; // saving under a name that already exists, not saving over a newer version
      const where = store.kind === "folder" ? "on disk after you opened it" : "in another tab after you opened it";
      const ok = await confirmDialog(taken
        ? { title: "Replace existing document?", message: "“" + path + "” already exists. Replace it with this document? The old text is kept in its version history.", confirm: "Replace", danger: true }
        : { title: "File changed", message: "“" + path + "” was changed " + where + ". Overwrite it with your version? The other version is kept in Version history either way.", confirm: "Overwrite", danger: true });
      if (ok && gen === docGen) return writeDoc({ force: true });
    } else {
      console.error("Save failed", e);
      t.update("Save failed: " + e.message + ". Your changes are kept as a draft in this browser; Download as Markdown saves a copy.", "error", 10000);
      if (e.status === 403 && store.kind === "folder") toast("Reopen the folder from Open… to save there again.", { timeout: 8000 });
    }
    return false;
  }
}

// Saves under a new path (".md" is added when no Markdown extension is given). If the save does not
// happen (cancelled overwrite, error), the document keeps its previous path.
const defaultExt = () => (doc.mode === "text" ? "." + (extOf(doc.name) || "txt") : ".md");
const withExt = (v) => (isEditable(v) ? v : v + defaultExt());
app.saveAs = async () => {
  if (saving) await saving;
  if (doc.mode === "view") await app.convertToMarkdown(); // a view is saved as its Markdown
  if (doc.mode === "view") return;
  const suggestion = doc.path || (doc.named && isEditable(doc.name) ? doc.name : fileBase() + defaultExt());
  const folder = store.kind === "folder";
  const path = await promptDialog({
    title: "Save as", label: folder ? "File path inside " + store.rootName : "Name in your browser library (use / for folders)", value: suggestion, confirm: "Save",
    // the same rules storage applies, checked here so the dialog can say what is wrong and stay open
    validate: (v) => { if (!v) return "Enter a file name"; if (!isEditable(withExt(v))) return "Save as Markdown (.md) or plain text (.txt)"; try { checkDocPath(withExt(v)); return ""; } catch (e) { return e.message; } }
  });
  if (!path) return;
  const target = checkDocPath(withExt(path));
  if (!(await confirmKindChange(doc.mode, target))) return;
  const prevPath = doc.path, prevMtime = doc.mtime;
  if (prevPath && dirname(prevPath) !== dirname(target)) await relocateImages(prevPath, target);
  doc.path = target; doc.mtime = null;
  setCurrentFile(target);
  saving = writeDoc({ force: false }).finally(() => { saving = null; });
  const ok = await saving;
  if (!ok) { doc.path = prevPath; doc.mtime = prevMtime; setCurrentFile(prevPath); }
  else {
    doc.name = target.split("/").pop(); doc.named = false; doc.handle = null;
    if (!prevPath) saveLocal("draft:untitled", null);
    // saved as the other kind (Markdown <-> plain text): show it the way it will open from now on
    if (formatOf(target).mode !== doc.mode) openContent(doc.savedMarkdown, { path: target, name: doc.name, mtime: doc.mtime });
  }
  refreshTitle();
};
// Saving or renaming a Markdown file as plain text (or the other way round) changes how it opens: a .txt
// file shows its text as typed, Markdown symbols and all. Asks first. Resolves true to go ahead.
function confirmKindChange(mode, target) {
  const to = formatOf(target).mode;
  if (to === mode || !(mode === "markdown" || mode === "text") || !(to === "markdown" || to === "text")) return Promise.resolve(true);
  return confirmDialog(to === "text"
    ? { title: "Save as plain text?", message: "“" + target + "” will open as plain text, showing the Markdown symbols (# ** -) instead of formatting.", confirm: "Use plain text" }
    : { title: "Save as Markdown?", message: "“" + target + "” will open as Markdown, so symbols such as # or * in the text become formatting.", confirm: "Use Markdown" });
}
// Save As into another folder: images stored beside the old document ("assets/pic.png") would no longer
// resolve from the new place, so each one is copied beside the new document and its link updated, as
// one undoable change. Images that cannot be read are left as they are.
async function relocateImages(fromPath, toPath) {
  const srcs = new Set();
  view.state.doc.descendants((n) => { if (n.type === N.image && n.attrs.src && !isDirectSrc(n.attrs.src)) srcs.add(n.attrs.src); });
  if (!srcs.size) return;
  const moved = new Map();
  for (const src of srcs) {
    try {
      const blob = await loadLocalImage(src, fromPath);
      if (blob) moved.set(src, await store.saveAsset(toPath, decodeURIComponent(src.split(/[?#]/)[0].split("/").pop()), blob));
    } catch (e) { console.warn("Could not copy image", src, e); }
  }
  if (!moved.size) return;
  const tr = view.state.tr;
  view.state.doc.descendants((n, pos) => { if (n.type === N.image && moved.has(n.attrs.src)) tr.setNodeMarkup(pos, null, { ...n.attrs, src: moved.get(n.attrs.src) }); });
  view.dispatch(tr.setMeta("lockBypass", true)); // the links must follow the copies, even in a locked document
  forgetAssets();
  toast("Copied " + moved.size + (moved.size === 1 ? " image" : " images") + " next to the new document.", { kind: "success" });
}

/* ---------- links, images ---------- */
// Opens the link editor for the selection or a known link range.
app.editLink = (range) => openLinkEditor(view, range);
/**
 * Opens a link from the document:
 *   #anchor              scrolls to the heading with that slug
 *   relative .md path    opens that document in the editor (resolved against the open file)
 *   http(s), mailto, tel opens in a new tab, without giving the page access back to the editor
 *   anything else        refused (javascript:, data: …), see isSafeHref
 */
app.openLink = (href) => {
  if (/^#/.test(href)) { scrollToAnchor(href.slice(1)); return; }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && doc.path) {
    const target = joinPath(dirname(doc.path), decodeURIComponent(href.split("#")[0]));
    if (/\.(md|markdown)$/i.test(target)) { app.openPath(target); return; }
  }
  if (!isSafeHref(href)) { toast("This link was not opened: only web, email and phone links can be opened from the editor.", { kind: "error", timeout: 6000 }); return; }
  window.open(href, "_blank", "noopener,noreferrer");
};
// Heading slug for #anchor links: GitHub's rules. Must match slugify in export/render.js, which
// creates the anchors in exported HTML/PDF and the bookmarks in Word, so links work the same everywhere.
function slugify(s) { return s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-"); }
// Scrolls to the first heading whose slug matches `id` (case-insensitive), or says there is none.
function scrollToAnchor(id) {
  let target = null;
  const want = decodeURIComponent(id).toLowerCase();
  view.state.doc.descendants((n, pos) => {
    if (target != null) return false;
    if (n.type === N.heading && slugify(n.textContent) === want) target = pos;
    return n.isBlock && !n.isTextblock;
  });
  if (target != null) scrollToPos(target);
  else toast("No heading matches #" + id);
}
// Moves the cursor into the block at `pos` and scrolls it to the top of the window.
function scrollToPos(pos) {
  const dom = view.nodeDOM(pos);
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos + 1))));
  if (dom && dom.scrollIntoView) dom.scrollIntoView({ block: "start", behavior: "smooth" });
  view.focus();
}

// Hidden file input behind "Insert image"; reset after each pick so the same file can be picked again.
const imageInput = h("input", { type: "file", accept: "image/*", class: "visually-hidden", tabindex: "-1", "aria-hidden": "true" });
imageInput.addEventListener("change", async () => {
  const f = imageInput.files && imageInput.files[0];
  imageInput.value = "";
  if (f) insertImageFile(f);
});
// Inserts an image file at the cursor: stored in assets/ next to the document when possible (dialogs.js).
async function insertImageFile(file) {
  if (refuseWhenLocked()) return;
  const r = await imageFromFile(file, doc.path);
  if (r) C.insertImage(r.src, r.alt)(view.state, view.dispatch);
  view.focus();
}
app.pickImage = () => imageInput.click();

// Hidden file input behind "Open file from computer" (also used by the Open dialog).
const openLocal = h("input", { type: "file", accept: ACCEPT, class: "visually-hidden", tabindex: "-1", "aria-hidden": "true" });
openLocal.addEventListener("change", () => {
  const f = openLocal.files && openLocal.files[0];
  openLocal.value = "";
  if (f) openFileObject(f);
});
// Opens a File from the computer (picker, drop, or the operating system's "Open with") as an untitled
// document. Refuses what would freeze the tab or show garbage: files over 50 MB and binary files.
async function openFileObject(file, handle = null) {
  if (!isOpenable(file.name)) { toast("“" + file.name + "” is not a type the editor opens.", { kind: "error", timeout: 6000 }); return; }
  if (file.size > MAX_FILE) { toast("“" + file.name + "” is too large to open (over 50 MB).", { kind: "error", timeout: 6000 }); return; }
  let text;
  try { text = await file.text(); } catch (e) { toast("Could not read “" + file.name + "”: " + e.message, { kind: "error", timeout: 6000 }); return; }
  if (text.includes("\u0000")) { toast("“" + file.name + "” is not a text file.", { kind: "error", timeout: 6000 }); return; }
  // a handle is kept only for files that are edited in their own format, so Save writes back to them
  // (with the file's modified time, so a later save can tell whether another program changed it meanwhile)
  const keep = handle && isEditable(file.name) ? handle : null;
  app.openText(text.replace(/^﻿/, ""), file.name, keep, keep ? file.lastModified : null);
}

/* ---------- other dialogs ---------- */
app.openFiles = () => openFileBrowser(app);
// Version history of the open file (app/history.js). Restoring replaces the whole document in a
// single transaction, so it is one Undo step and nothing is written until the user saves.
app.showHistory = () => {
  if (!doc.path) { toast("Save the document first; versions are kept from then on."); return; }
  openHistory(app, doc.path, (markdown) => {
    if (refuseWhenLocked()) return;
    // one undoable change, so the current text is never lost
    replaceDocument(contentFor(markdown));
  });
};
// Replaces the whole document as one undoable change. The cursor goes to the start and nothing is
// scrolled: after replacing everything the cursor would otherwise sit at the end of the new text, and
// scrollIntoView would throw the page down to the bottom.
function replaceDocument(content) {
  const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, content);
  view.dispatch(tr.setSelection(TextSelection.atStart(tr.doc)));
  view.focus();
}
app.showShortcuts = () => showShortcuts();
// Exports: Markdown is a plain download; PDF (print dialog), Word and HTML are built in this browser by
// export/browser.js, after the dialog in app/exporter.js has collected the options.
app.exportAs = (format) => {
  if (format === "md" && doc.mode === "text") return downloadText(docText(), doc.name);
  if (format === "md") return exportMarkdown(view, fileBase());
  openExportDialog(format, { view, title: contentTitle() || docTitle(), base: fileBase(), settings, docPath: doc.path, nameKey: exportNameKey() });
};

// Where the export dialog remembers a custom file name for this document (only for saved documents).
const exportNameKey = () => (doc.path ? store.id + ":" + doc.path : null);

/* ---------- sync across devices (sync/, docs/sync.md) ---------- */
// Created at boot. Documents sync changed reach the open one through filesChannel like a save in another
// tab; a deletion from another device turns the open document into an untitled draft, as a local one does.
let sync = null;
function startSync() {
  sync = createSync({
    onChanged: (c) => {
      if (c.type === "removed" && store.kind === "library") {
        if (c.path === doc.path) toast("“" + c.path + "” was deleted on another device. It stays open here as an unsaved draft.", { timeout: 7000 });
        app.onFileRemoved(c.path);
      }
    },
    onNeedsSignIn: () => toast("Sync is paused until you sign in to Google again.", { timeout: 15000, action: { label: "Sign in", run: () => app.syncNow() } }),
    onConflicts: (list) => toast(list.length === 1
      ? "“" + list[0].path + "” was changed on two devices. The other device's version is saved as “" + list[0].copy + "”."
      : list.length + " documents were changed on two devices. The other versions are saved beside them, marked “(other device)”.", { timeout: 12000 })
  });
}
app.openSync = () => openSyncDialog(sync, { guideUrl: REPO_URL + "/blob/main/docs/sync.md" });
app.connectClaude = () => openClaudeDialog({
  folderName: store.kind === "folder" ? store.rootName : null, canPickFolder: store.info().canPickFolder,
  openFolder: () => app.openFolder(), guideUrl: REPO_URL + "/blob/main/docs/claude.md"
});
app.syncNow = async () => {
  if (!sync || !sync.status().on) return app.openSync();
  if (syncing) return;
  syncing = true;
  const t = toast("Syncing…", { kind: "busy", timeout: 0 });
  try { const out = await sync.syncNow({ interactive: true }); t.update("Synced. " + syncSummary(out || {}), "success", 4000); }
  catch (e) { t.update(e.message, "error", 6000); }
  finally { syncing = false; }
};

/* ---------- writing tools: outline, focus, typewriter, rich copy ---------- */
const outline = createOutline({ getView: () => view, onClose: () => app.toggleOutline(false) });
app.toggleOutline = (on = !settings.outline) => {
  settings.outline = !!on; saveSettings();
  outline.setOpen(settings.outline);
};
app.toggleFocus = (on = !settings.focus) => {
  settings.focus = !!on; saveSettings(); applyDocSettings();
  toast(settings.focus ? "Focus mode on: everything but the paragraph you are writing is dimmed." : "Focus mode off");
};
app.toggleTypewriter = (on = !settings.typewriter) => { settings.typewriter = !!on; saveSettings(); applyDocSettings(); };

/**
 * Copies the selection, or the whole document when nothing is selected, as formatted text (HTML) with
 * the Markdown as the plain-text version, so it pastes formatted into mail, Google Docs, Word or chat and
 * as Markdown into a code editor. A plain-text file is copied as text.
 */
app.copyRich = async () => {
  const sel = view.state.selection;
  const whole = sel.empty;
  if (doc.mode === "text") {
    const text = whole ? docText() : view.state.doc.textBetween(sel.from, sel.to, "\n");
    try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Your browser did not allow copying. Select the text and press " + MOD + "+C.", { kind: "error" }); }
    return;
  }
  const markdown = whole ? docText() : serializeMarkdown(view.state.doc.cut(sel.from, sel.to));
  if (!window.ClipboardItem || !navigator.clipboard || !navigator.clipboard.write) {
    toast("This browser cannot copy formatted text. Select the text and press " + MOD + "+C.", { kind: "error" });
    return;
  }
  try {
    // the HTML is built while the clipboard write is pending, so Safari still counts the click
    const html = import("../../export/browser.js").then((m) => m.clipboardHtml({ markdown, docPath: doc.path }))
      .then((body) => new Blob([body], { type: "text/html" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/html": html, "text/plain": new Blob([markdown], { type: "text/plain" }) })]);
    toast(whole ? "Copied the document as formatted text" : "Copied as formatted text", { kind: "success" });
  } catch (e) { toast("Could not copy: " + (e && e.message || e), { kind: "error", timeout: 6000 }); }
};

/* ---------- recent files ---------- */
// The last documents opened, newest first, per storage (a folder's files only open while it is the one
// in use). Kept in localStorage; at most 12.
const RECENT_MAX = 12;
function recentList() { const r = load("recent", []); return Array.isArray(r) ? r : []; }
function rememberRecent(path) {
  const list = recentList().filter((r) => !(r.store === store.id && r.path === path));
  list.unshift({ store: store.id, path, at: Date.now() });
  saveLocal("recent", list.slice(0, RECENT_MAX));
}
function forgetRecent(path, renamedTo) {
  const list = recentList().map((r) => (r.store === store.id && r.path === path ? (renamedTo ? { ...r, path: renamedTo } : null) : r)).filter(Boolean);
  saveLocal("recent", list);
}
// Menu items for the document menu: recent files in this storage, without the open one.
function recentItems() {
  return recentList().filter((r) => r.store === store.id && r.path !== doc.path).slice(0, 6).map((r) => ({
    label: r.path.split("/").pop(), hint: r.path.includes("/") ? r.path.slice(0, r.path.lastIndexOf("/")) : "", icon: formatOf(r.path) && formatOf(r.path).mode !== "markdown" ? "File" : "Markdown",
    indent: true, run: () => app.openPath(r.path)
  }));
}

/* ---------- changes made outside the editor ---------- */
// A file open from a folder on this computer (or the file it was opened from) can be changed by another
// program, a sync client or git. Every few seconds while the tab is visible, and when the window regains
// focus, the file's date is compared with the one it had when loaded. A file without unsaved changes is
// reloaded in place (one undoable change, so Undo brings the previous text back); with unsaved changes
// the user chooses which version to keep. Library files can only change in another tab of this editor,
// which says so through filesChannel.
let watching = false, outsideAsked = null;
// The open "changed outside the editor" question (outsideToast, declared at the top). Only one is shown at
// a time, and it goes away when the document is saved, reloaded or replaced, so it never goes stale.
function dismissOutsideToast() { if (outsideToast) { outsideToast.dismiss(); outsideToast = null; } }
async function outsideMtime() {
  if (doc.handle && !doc.path) {
    if (doc.handle.queryPermission && (await doc.handle.queryPermission({ mode: "read" })) !== "granted") return null;
    return (await doc.handle.getFile()).lastModified;
  }
  if (doc.path && store.backend.stat) return store.backend.stat(doc.path);
  return null;
}
async function readOutside() {
  if (doc.handle && !doc.path) { const f = await doc.handle.getFile(); return { content: await f.text(), mtime: f.lastModified }; }
  const f = await store.read(doc.path); return { content: f.content, mtime: f.mtime };
}
async function checkOutside() {
  if (watching || saving || document.visibilityState !== "visible" || doc.mtime == null || (!doc.path && !doc.handle)) return;
  watching = true;
  const gen = docGen;
  try {
    const mtime = await outsideMtime();
    if (mtime == null || mtime === doc.mtime || mtime === outsideAsked || gen !== docGen || saving) return;
    const f = await readOutside();
    if (gen !== docGen || saving) return;
    const theirs = doc.mode === "markdown" ? serializeMarkdown(parseMarkdown(f.content)) : f.content;
    if (theirs === doc.savedMarkdown || f.content === doc.savedMarkdown) { doc.mtime = f.mtime; return; } // only touched
    if (!doc.dirty) { dismissOutsideToast(); loadOutside(f); toast("“" + doc.name + "” was changed outside the editor and has been reloaded.", { action: { label: "Undo", run: () => { undo(view.state, view.dispatch); } } }); return; }
    outsideAsked = f.mtime;
    dismissOutsideToast();
    outsideToast = toast("“" + doc.name + "” was changed outside the editor. You have unsaved changes here.", {
      timeout: 0,
      action: { label: "Choose…", run: async () => {
        outsideToast = null;
        if (gen !== docGen) return;
        const useFile = await confirmDialog({ title: "Which version do you want?", message: "The file was changed by another program since you opened it, and you have unsaved changes here. Load the file's version (your text stays one Undo away), or keep yours: saving then asks before writing over the file.", confirm: "Load the file's version" });
        if (useFile && gen === docGen) loadOutside(await readOutside());
      } }
    });
  } catch { /* the file may be mid-write, moved or deleted: try again next time */ }
  finally { watching = false; }
}
// Puts the file's new text in the editor as one undoable change and makes it the saved baseline.
function loadOutside(f) {
  if (doc.mode === "view") { openContent(f.content, { path: doc.path, name: doc.name, mtime: f.mtime, handle: doc.handle, named: doc.named }); return; }
  const top = $("#scroller").scrollTop;
  const sel = view.state.selection.from;
  const content = contentFor(doc.mode === "text" ? f.content.replace(/\r\n?/g, "\n") : f.content);
  const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, content).setMeta("lockBypass", true);
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(sel, tr.doc.content.size))));
  view.dispatch(tr);
  $("#scroller").scrollTop = top;
  doc.mtime = f.mtime; outsideAsked = null;
  doc.savedMarkdown = docText(); doc.dirty = false;
  refreshTitle(); storeDraft();
}
// polled only for files on this computer; a library file is checked when another tab says it saved it
const onDisk = () => store.kind === "folder" || (!!doc.handle && !doc.path);
setInterval(() => { if (onDisk()) checkOutside(); }, 4000);
window.addEventListener("focus", () => setTimeout(() => { if (onDisk()) checkOutside(); }, 150));

/* ---------- rename ---------- */
// Other tabs of the editor hear about renames, so a tab that has the renamed file open follows it to its
// new name instead of saving the old name back.
const filesChannel = "BroadcastChannel" in window ? new BroadcastChannel("mde-files") : null;
// Keys kept per document path (the draft and the remembered export name) move with the file.
function moveLocalKeys(from, to) {
  for (const prefix of ["draft:", "export-name:"]) {
    const v = load(prefix + store.id + ":" + from, null);
    if (v != null) { saveLocal(prefix + store.id + ":" + to, v); saveLocal(prefix + store.id + ":" + from, null); }
  }
  const last = load("last", null);
  if (last && last.store === store.id && last.path === from) saveLocal("last", { path: to, store: store.id });
}
// Updates the open document after its file was renamed (here or in another tab).
function followRename(from, to, mtime) {
  forgetRecent(from, to);
  if (doc.path !== from) return false;
  doc.path = to; doc.name = to.split("/").pop(); doc.named = false;
  if (mtime != null) doc.mtime = mtime;
  setCurrentFile(to);
  refreshTitle();
  return true;
}
/**
 * Asks for a new name for a stored document and renames it, with its drafts and version history.
 * The extension is kept unless another one is typed; a name that is taken (ignoring case) is refused
 * with a free name offered instead. Resolves to the new path, or null when nothing changed.
 * @param {string} path  the document to rename
 */
app.renamePath = async (path) => {
  if (path === doc.path && saving) await saving;
  let listed = [];
  try { listed = await store.list(); } catch { /* storage answers 409 below instead */ }
  const taken = listed.map((f) => f.path);
  const before = listed.find((f) => f.path === path);
  const ext = extOf(path) ? "." + path.split(".").pop() : "";
  const slash = path.lastIndexOf("/") + 1;
  const fromMode = (formatOf(path) || FORMATS[0]).mode;
  // the extension stays unless another one the editor opens is typed
  const withOwnExt = (v) => (isOpenable(v) ? v : v + (ext || ".md"));
  const folder = store.kind === "folder";
  const value = await promptDialog({
    title: "Rename", label: folder ? "New name (path inside " + store.rootName + ")" : "New name (use / for folders)",
    value: path, select: [slash, path.length - ext.length], confirm: "Rename",
    note: "Drafts and version history move with the document.",
    validate: (v) => {
      if (!v) return "Enter a name";
      let p;
      try { p = checkDocPath(withOwnExt(v)); } catch (e) { return e.message; }
      // Markdown and plain text can switch (with a question); other types keep their kind
      const toMode = formatOf(p).mode;
      if (toMode !== fromMode && !(isEditable(p) && (fromMode === "markdown" || fromMode === "text"))) return "Keep the " + ext + " extension for this kind of file";
      if (p !== path && taken.some((t) => t !== path && samePathIgnoringCase(t, p))) return "“" + p + "” already exists. Try “" + freePath(p, taken) + "”.";
      return "";
    }
  });
  if (!value) return null;
  const target = checkDocPath(withOwnExt(value));
  if (target === path) return null;
  if (!(await confirmKindChange(fromMode, target))) return null;
  const isOpen = doc.path === path;
  let r;
  try { r = await store.rename(path, target); }
  catch (e) {
    toast("Could not rename " + path + ": " + (e.status === 409 ? "“" + target + "” already exists." : e.message), { kind: "error", timeout: 6000 });
    return null;
  }
  moveLocalKeys(path, target);
  if (isOpen && formatOf(target).mode !== doc.mode && !doc.dirty) {
    // now a different kind of file (Markdown <-> plain text): open it the way it will open from now on
    try { const f = await store.read(target); openContent(f.content, { path: f.path, name: f.path.split("/").pop(), mtime: f.mtime }); } catch { followRename(path, target, r.mtime); }
  } else if (isOpen) {
    followRename(path, target, r.mtime);
    // images saved beside the document would not resolve from another folder; copy them along and save
    if (dirname(path) !== dirname(target)) {
      const text = docText();
      await relocateImages(path, target);
      if (docText() !== text) await app.save();
    }
  }
  filesChannel && filesChannel.postMessage({ type: "renamed", store: store.id, from: path, to: target, mtime: r.mtime, fromMtime: before ? before.mtime : null });
  toast("Renamed to “" + target + "”.", { kind: "success" });
  return target;
};
// Rename for the open document: a stored one is renamed in storage, an untitled one just gets a name
// (kept with its draft until it is saved).
app.rename = async () => {
  if (doc.path) return app.renamePath(doc.path);
  if (doc.handle) { toast("A file on your computer is renamed in your file manager. Save as… keeps a copy under a new name here.", { timeout: 6000 }); return; }
  const current = doc.named ? doc.name : fileBase() + defaultExt();
  const ext = extOf(current) ? "." + current.split(".").pop() : "";
  const value = await promptDialog({
    title: "Name this document", label: "Name", value: current, select: [0, current.length - ext.length], confirm: "Rename",
    note: "Kept in this browser until you save it.",
    validate: (v) => {
      if (!v) return "Enter a name";
      if (v.includes("/") || v.includes("\\")) return "A name cannot contain / or \\";
      const n = isOpenable(v) ? v : v + (ext || ".md");
      if (formatOf(n).mode !== doc.mode) return "Keep the " + (ext || ".md") + " extension";
      try { checkDocPath(n); return ""; } catch (e) { return e.message; }
    }
  });
  if (!value) return;
  doc.name = isOpenable(value) ? value : value + (ext || ".md");
  doc.named = true;
  writeDraft();
  refreshTitle();
};

// Downloads a plain-text file as it is.
function downloadText(text, name) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" })), download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast("Downloaded " + name, { kind: "success" });
}

/* ---------- where documents live: library, folder, or a single file ---------- */
// Switching storage closes the current document (after asking about unsaved changes) and starts a fresh
// untitled one, because the open document's path belongs to the storage it came from. Its draft stays.
async function switchStorage(change, then) {
  if (!(await confirmDiscard())) return;
  try {
    if ((await change()) === false) return; // picker cancelled
  } catch (e) { toast(e.message, { kind: "error", timeout: 6000 }); return; }
  forgetAssets();
  setDocument("", { path: null, name: "Untitled.md", savedMarkdown: "" });
  toast(store.kind === "folder" ? "Now editing the folder “" + store.rootName + "”" : "Back in your browser library", { kind: "success" });
  if (then) then();
}
app.openFolder = () => switchStorage(() => store.openFolder(), () => app.openFiles());
app.reconnectFolder = () => switchStorage(() => store.reconnectFolder(), () => app.openFiles());
app.useLibrary = () => switchStorage(() => store.useLibrary(), () => app.openFiles());
// "Open file from computer". Where the browser offers the file picker API (Chromium), the file's
// handle is kept, so Save writes back to it like a desktop editor; elsewhere it opens as an untitled
// document and Save stores it in the library or folder.
app.openLocalFile = async () => {
  if (typeof window.showOpenFilePicker !== "function") { openLocal.click(); return; }
  let handle;
  try {
    [handle] = await window.showOpenFilePicker({ id: "mde-open", types: [{ description: "Documents", accept: { "text/plain": ACCEPT.split(",") } }], excludeAcceptAllOption: false });
  } catch (e) { if (e.name !== "AbortError") openLocal.click(); return; }
  try { openFileObject(await handle.getFile(), handle); } catch (e) { toast("Could not open the file: " + e.message, { kind: "error", timeout: 6000 }); }
};
// A document was deleted from the Open dialog: if it is the open one, it becomes an untitled draft.
app.onFileRenamed = (from, to) => followRename(from, to);
app.onFileRemoved = (path) => {
  forgetRecent(path);
  if (doc.path !== path) { saveLocal("draft:" + store.id + ":" + path, null); return; } // its draft goes with it
  saveLocal(draftKey(), null);
  doc.path = null; doc.mtime = null; setCurrentFile(null);
  doc.dirty = true; refreshTitle(); storeDraft();
};

/* ---------- toolbar ---------- */
// A toolbar button with icon, tooltip and shortcut hint. mousedown is cancelled so clicking it keeps
// the editor's focus and selection (add class keep-focus to opt out).
function tbButton(iconName, tip, k, onClick, { label, cls = "" } = {}) {
  const b = h("button", { class: "tb-btn " + cls + (label ? " has-label" : ""), type: "button", "data-tip": tip, "data-kbd": k || null, "aria-label": tip },
    svg(iconName, 16), label ? h("span", null, label) : null);
  b.addEventListener("mousedown", (e) => { if (!b.classList.contains("keep-focus")) e.preventDefault(); });
  b.addEventListener("click", onClick);
  return b;
}
function chevron() { return h("span", { class: "tb-caret" }, svg("ChevronDown", 12)); }

// The document outline for the title menu: headings of levels 1-3, top level and inside quotes, lists
// and sections (not inside tables).
function outlineItems() {
  const items = [];
  view.state.doc.descendants((n, pos) => {
    if (n.type === N.heading && n.attrs.level <= 3 && n.textContent.trim()) {
      items.push({ label: n.textContent.trim(), cls: "lvl-" + n.attrs.level, run: () => scrollToPos(pos), render: (row) => row.classList.add("outline-item", "lvl-" + n.attrs.level) });
    }
    return n.isBlock && !n.isTextblock && n.type !== N.table;
  });
  return items;
}

// Builds the toolbar: document menu (title), formatting tools, Insert menu, save state, undo/redo,
// Export, theme and More. Items with class tb-extra are hidden on narrow screens (ui.css), where the
// same actions remain reachable through the Insert and More menus and the slash menu.
function buildToolbar() {
  const tb = $("#toolbar");
  const titleBtn = h("button", { class: "tb-doc", type: "button", id: "doc-title", "aria-label": "Document menu", "data-tip": "Document, outline and files" },
    svg("File", 16), h("span", { class: "tb-doc-title", id: "doc-title-text" }, "Untitled"), chevron());
  titleBtn.addEventListener("mousedown", (e) => e.preventDefault());
  titleBtn.addEventListener("click", () => {
    const outlineMenu = outlineItems();
    const recent = recentItems();
    menuFromButton(titleBtn, [
      { label: "New document", icon: "New", run: () => app.newDoc() },
      { label: "Open…", icon: "Folder", kbd: "Mod-O", run: () => app.openFiles() },
      { label: "Open file from computer…", icon: "Import", run: () => app.openLocalFile() },
      ...(store.info().canPickFolder ? [{ label: store.kind === "folder" ? "Open another folder…" : "Open folder…", icon: "Folder", run: () => app.openFolder() }] : []),
      { type: "sep" },
      { label: doc.path || doc.handle ? "Save" : "Save…", icon: "Save", kbd: "Mod-S", disabled: doc.mode === "view" || ((!!doc.path || !!doc.handle) && !doc.dirty), run: () => app.save() },
      { label: doc.mode === "view" ? "Save as Markdown…" : "Save as…", icon: "Save", run: () => app.saveAs() },
      { label: "Rename…", icon: "Edit", kbd: "F2", disabled: !!doc.handle && !doc.path, run: () => app.rename() },
      ...(doc.mode !== "markdown" ? [{ label: "Convert to Markdown", icon: "Markdown", run: () => app.convertToMarkdown() }] : []),
      ...(doc.format === "notebook" ? [
        { label: "Show code cells", checked: settings.nbCode !== false, indent: true, run: () => app.setNotebookOption("nbCode") },
        { label: "Show outputs", checked: settings.nbOutputs !== false, indent: true, run: () => app.setNotebookOption("nbOutputs") }
      ] : []),
      { label: doc.mode === "text" ? "Download " + doc.name : "Download as Markdown", icon: "Markdown", run: () => app.exportAs("md") },
      { label: "Version history…", icon: "History", disabled: !doc.path, run: () => app.showHistory() },
      { type: "sep" },
      { label: "Copy as formatted text", icon: "CopyRich", run: () => app.copyRich() },
      { label: "Find and replace…", icon: "Search", kbd: "Mod-Alt-F", run: () => openFind(view, { replace: true }) },
      ...(recent.length ? [{ type: "sep" }, { type: "header", label: "Recent" }, ...recent] : []),
      { type: "sep" },
      { label: settings.outline ? "Hide outline sidebar" : "Show outline sidebar", icon: "Sidebar", kbd: "Mod-Alt-O", run: () => app.toggleOutline() },
      ...(outlineMenu.length ? [{ type: "header", label: "Outline" }, ...outlineMenu] : [])
    ], { className: "menu-scroll doc-menu", width: 300 });
  });

  const fontBtn = h("button", { class: "tb-btn tb-extra has-caret", type: "button", "data-tip": "Fonts", "aria-label": "Fonts" }, svg("Font", 16), chevron());
  fontBtn.addEventListener("mousedown", (e) => e.preventDefault());
  fontBtn.addEventListener("click", () => {
    const opt = (key, value, label) => ({ label, checked: settings[key] === value, indent: true, run: () => { settings[key] = value; saveSettings(); applyDocSettings(); } });
    menuFromButton(fontBtn, [
      { type: "header", label: "Headings" }, opt("headingFont", "serif", "Serif"), opt("headingFont", "sans", "Sans"), opt("headingFont", "mono", "Mono"),
      { type: "sep" },
      { type: "header", label: "Text" }, opt("textFont", "sans", "Sans"), opt("textFont", "serif", "Serif"), opt("textFont", "mono", "Mono")
    ], { width: 190 });
  });

  const widthBtn = tbButton("Width", "Page width", null, () => {
    settings.wide = !settings.wide; saveSettings(); applyDocSettings();
    widthBtn.classList.toggle("is-on", settings.wide);
  });
  widthBtn.classList.add("tb-extra"); widthBtn.classList.toggle("is-on", !!settings.wide);

  const insertBtn = h("button", { class: "tb-btn has-label has-caret", type: "button", "aria-label": "Insert", "data-tip": "Insert a block" }, svg("Add", 16), h("span", null, "Insert"), chevron());
  insertBtn.classList.add("edit-only");
  insertBtn.addEventListener("mousedown", (e) => e.preventDefault());
  insertBtn.addEventListener("click", () => {
    menuFromButton(insertBtn, [
      { type: "header", label: "Blocks" },
      ...TURN_INTO.map((t) => ({ label: t.label, icon: t.icon, kbd: t.kbd, run: () => { turnIntoRun(t.id)(view); view.focus(); } })),
      { type: "header", label: "Insert" },
      ...insertItems(app).map((it) => ({ ...it, run: () => { it.run(view); view.focus(); } }))
    ], { className: "menu-scroll", width: 260 });
  });

  const undoBtn = tbButton("Undo", "Undo", "Mod-Z", () => { undo(view.state, view.dispatch); view.focus(); });
  undoBtn.id = "btn-undo";
  const redoBtn = tbButton("Redo", "Redo", "Mod-Shift-Z", () => { redo(view.state, view.dispatch); view.focus(); });
  redoBtn.id = "btn-redo";
  // Lock / unlock (view mode). applyLock sets its icon, label and tooltip.
  const lockBtn = tbButton("Unlock", "Lock (view only)", "Mod-Shift-L", () => app.toggleLock(), { cls: "tb-lock" });
  lockBtn.id = "btn-lock";

  const exportBtn = h("button", { class: "tb-btn tb-export has-label has-caret", type: "button", "data-tip": "Export", "aria-label": "Export" }, svg("Export", 16), h("span", null, "Export"), chevron());
  exportBtn.addEventListener("mousedown", (e) => e.preventDefault());
  exportBtn.addEventListener("click", () => {
    menuFromButton(exportBtn, [
      { label: "PDF (.pdf)", icon: "Pdf", kbd: "Mod-Shift-P", run: () => app.exportAs("pdf") },
      { label: "Word (.docx)", icon: "Word", run: () => app.exportAs("docx") },
      { label: "Markdown (.md)", icon: "Markdown", run: () => app.exportAs("md") },
      { label: "Web page (.html)", icon: "Html", run: () => app.exportAs("html") }
    ], { align: "end", width: 230 });
  });

  const themeBtn = tbButton(settings.theme === "dark" ? "Moon" : settings.theme === "light" ? "Sun" : "Preview", "Theme", null, () => {
    const cur = settings.theme;
    menuFromButton(themeBtn, [
      { label: "System", icon: "Preview", checked: cur === "system", run: () => setTheme("system") },
      { label: "Light", icon: "Sun", checked: cur === "light", run: () => setTheme("light") },
      { label: "Dark", icon: "Moon", checked: cur === "dark", run: () => setTheme("dark") }
    ], { align: "end", width: 170 });
  });
  themeBtn.classList.add("tb-extra");
  function setTheme(t) { settings.theme = t; saveSettings(); applyTheme(); themeBtn.replaceChildren(svg(t === "dark" ? "Moon" : t === "light" ? "Sun" : "Preview", 16)); }

  const moreBtn = tbButton("More", "More", null, () => {
    menuFromButton(moreBtn, [
      { label: "Find and replace…", icon: "Search", kbd: "Mod-Alt-F", run: () => openFind(view, { replace: true }) },
      { type: "sep" },
      { label: "Expand all sections", icon: "Details", run: () => view.dispatch(view.state.tr.setMeta(detailsKey, { all: true })) },
      { label: "Collapse all sections", icon: "Details", run: () => view.dispatch(view.state.tr.setMeta(detailsKey, { all: false })) },
      { type: "sep" },
      { type: "header", label: "Theme" },
      { label: "System", icon: "Preview", indent: true, checked: settings.theme === "system", run: () => setTheme("system") },
      { label: "Light", icon: "Sun", indent: true, checked: settings.theme === "light", run: () => setTheme("light") },
      { label: "Dark", icon: "Moon", indent: true, checked: settings.theme === "dark", run: () => setTheme("dark") },
      { type: "sep" },
      { label: "Spell check", icon: "Check", checked: !!settings.spellcheck, run: () => { settings.spellcheck = !settings.spellcheck; saveSettings(); applyDocSettings(); } },
      { label: "Focus mode", icon: "Focus", kbd: "Mod-Alt-J", checked: !!settings.focus, run: () => app.toggleFocus() },
      { label: "Typewriter scrolling", icon: "Text", checked: !!settings.typewriter, run: () => app.toggleTypewriter() },
      { label: "Outline sidebar", icon: "Sidebar", kbd: "Mod-Alt-O", checked: !!settings.outline, run: () => app.toggleOutline() },
      { type: "sep" },
      { label: (sync && sync.status().on) ? "Sync now" : "Sync across devices…", icon: "Sync", run: () => app.syncNow() },
      ...((sync && sync.status().on) ? [{ label: "Sync settings…", icon: "Sync", indent: true, run: () => app.openSync() }] : []),
      { label: "Connect Claude…", icon: "Claude", run: () => app.connectClaude() },
      { type: "sep" },
      { label: "Name new documents from their first heading", icon: "H1", checked: !!settings.headingNames, run: () => { settings.headingNames = !settings.headingNames; saveSettings(); refreshTitle(); } },
      { label: "Keyboard shortcuts", icon: "Keyboard", kbd: "Mod-/", run: () => app.showShortcuts() },
      { type: "sep" },
      { type: "header", label: "Version " + APP_VERSION },
      { label: "Source code on GitHub", icon: "OpenLink", run: () => window.open(REPO_URL, "_blank", "noopener,noreferrer") },
      { label: "Licence", icon: "File", run: () => window.open("LICENSE.txt", "_blank", "noopener,noreferrer") },
      { label: "Third-party licences", icon: "File", run: () => window.open("THIRD_PARTY_NOTICES.txt", "_blank", "noopener,noreferrer") }
    ], { align: "end", width: 250 });
  });

  // buttons that open a menu say so to screen readers (aria-expanded is kept by the popover)
  for (const b of [titleBtn, fontBtn, insertBtn, exportBtn, themeBtn, moreBtn]) { b.setAttribute("aria-haspopup", "menu"); b.setAttribute("aria-expanded", "false"); }

  tb.append(
    h("div", { class: "tb-group" }, titleBtn),
    h("div", { class: "tb-group tb-tools" },
      fontBtn, widthBtn, h("span", { class: "tb-sep" }),
      tbButton("Table", "Insert table", null, () => { C.insertTable(3, 3)(view.state, view.dispatch); view.focus(); }, { cls: "tb-extra edit-only" }),
      tbButton("Image", "Insert image", null, () => app.pickImage(), { cls: "tb-extra edit-only" }),
      tbButton("Checklist", "Checklist", "Mod-Shift-9", () => { C.toggleList(N.task_list)(view.state, view.dispatch); view.focus(); }, { cls: "tb-extra edit-only" }),
      tbButton("Math", "Equation", "Mod-Shift-M", () => { C.insertMathBlock(view.state, view.dispatch); }, { cls: "tb-extra edit-only" }),
      insertBtn),
    h("div", { class: "tb-spacer" }),
    h("div", { class: "tb-group tb-right" },
      h("span", { class: "save-state", id: "save-state", "data-tip": "" }),
      lockBtn, undoBtn, redoBtn, h("span", { class: "tb-sep" }), exportBtn, themeBtn, moreBtn),
    openLocal, imageInput);
}

/* ---------- drag and drop: .md files open, images insert ---------- */
// Drag and drop onto the page: a .md/.markdown/.txt file opens (as an untitled document), images are
// inserted where they are dropped. Pasted image files are inserted too. The depth counter keeps the
// drop highlight steady while the pointer moves over child elements.
function setupDrop() {
  const scroller = $("#scroller");
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  scroller.addEventListener("dragenter", (e) => { if (hasFiles(e)) { depth++; document.body.classList.add("is-dropping"); } });
  scroller.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; document.body.classList.remove("is-dropping"); } });
  scroller.addEventListener("drop", () => { depth = 0; document.body.classList.remove("is-dropping"); });
  // A locked editor takes no drops of its own, and a file dropped on the page would be opened by the
  // browser, replacing the editor. Dragging over must be accepted for the drop to arrive here.
  scroller.addEventListener("dragover", (e) => { if (app.locked && hasFiles(e)) e.preventDefault(); });
  scroller.addEventListener("drop", (e) => {
    if (!app.locked || !hasFiles(e)) return;
    e.preventDefault();
    const md = Array.from(e.dataTransfer.files).find((f) => isOpenable(f.name));
    if (md) openFileObject(md); else refuseWhenLocked();
  });
  view.setProps({
    handleDrop(v, e) {
      const files = e.dataTransfer && Array.from(e.dataTransfer.files || []);
      if (!files || !files.length) return false;
      e.preventDefault();
      const md = files.find((f) => isOpenable(f.name));
      if (md) { openFileObject(md); return true; }
      const img = files.filter((f) => f.type.startsWith("image/"));
      if (!img.length) { toast("This file type cannot be opened here. Markdown, text, notebooks, tables, code and images can.", { kind: "error", timeout: 5000 }); return true; }
      if (img.length) {
        const coords = v.posAtCoords({ left: e.clientX, top: e.clientY });
        if (coords) v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(coords.pos))));
        img.forEach(insertImageFile);
        return true;
      }
      return false;
    },
    handlePaste(v, e) {
      const files = e.clipboardData && Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith("image/"));
      if (files && files.length) { files.forEach(insertImageFile); return true; }
      return false;
    }
  });
}

// Selects the whole document. A locked editor holds no selection of its own (it is not editable), so
// the browser's selection is used and the editor reads it back; Copy then still writes Markdown.
function selectAll() {
  if (!app.locked) { view.focus(); view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc))); return; }
  const range = document.createRange();
  range.selectNodeContents(view.dom);
  const sel = getSelection();
  sel.removeAllRanges(); sel.addRange(range);
}

/* ---------- right-click menu (replaces the browser's) ---------- */
// Right-click menu, replacing the browser's: link actions, clipboard, select all and basic formatting.
// "Paste" from a menu needs the async Clipboard API, which asks for permission; when it is refused the
// user is told to use the keyboard shortcut, which always works.
function setupContextMenu() {
  async function paste(plain) {
    view.focus();
    let text = "";
    try { text = await navigator.clipboard.readText(); } catch { toast("Allow clipboard access to paste from the menu, or press " + MOD + "+V", { kind: "error" }); return; }
    if (!text) return;
    const inCode = view.state.selection.$from.parent.type.spec.code;
    if (!plain && !inCode && looksLikeMarkdown(text)) {
      const d = parseMarkdown(text.replace(/\r\n?/g, "\n"));
      view.dispatch(view.state.tr.replaceSelection(new Slice(d.content, 0, 0)).scrollIntoView());
    } else view.pasteText(text);
  }
  view.dom.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const hasSel = !view.state.selection.empty;
    const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
    const link = hit ? C.linkRange(view.state, hit.pos) : null;
    if (hit && !hasSel && !(view.state.selection instanceof NodeSelection)) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))).setMeta("pointer", true));
    const run = (fn) => () => { view.focus(); fn(); };
    const locked = app.locked;
    const items = [
      ...(link ? [
        { label: "Open link", icon: "OpenLink", run: () => app.openLink(link.href) },
        ...(locked ? [] : [
          { label: "Edit link", icon: "Edit", run: () => app.editLink(link) },
          { label: "Remove link", icon: "Unlink", run: run(() => view.dispatch(view.state.tr.removeMark(link.from, link.to, schema.marks.link))) }
        ]),
        { type: "sep" }
      ] : []),
      ...(locked ? [] : [{ label: "Cut", icon: "Copy", kbd: "Mod-X", disabled: !hasSel, run: run(() => document.execCommand("cut")) }]),
      { label: "Copy", icon: "Copy", kbd: "Mod-C", disabled: !hasSel, run: run(() => document.execCommand("copy")) },
      { label: hasSel ? "Copy as formatted text" : "Copy document as formatted text", icon: "CopyRich", run: () => app.copyRich() },
      ...(locked ? [] : [
        { label: "Paste", icon: "Import", kbd: "Mod-V", run: () => paste(false) },
        { label: "Paste as plain text", icon: "Text", kbd: "Mod-Shift-V", run: () => paste(true) }
      ]),
      { type: "sep" },
      { label: "Select all", icon: "Preview", kbd: "Mod-A", run: () => selectAll() },
      { type: "sep" },
      { label: locked ? "Unlock to edit" : "Lock (view only)", icon: locked ? "Unlock" : "Lock", kbd: "Mod-Shift-L", run: () => app.toggleLock() },
      ...(hasSel && !locked ? [{ type: "sep" }, { label: "Bold", icon: "Bold", kbd: "Mod-B", run: run(() => C.toggleBold(view.state, view.dispatch)) }, { label: "Italic", icon: "Italic", kbd: "Mod-I", run: run(() => C.toggleItalic(view.state, view.dispatch)) }, { label: "Link…", icon: "Link", kbd: "Mod-K", run: () => app.editLink() }] : [])
    ];
    const m = buildMenu(items, { onRun: () => rec.close("run"), width: 230 });
    const rec = openPopover(m.el, { rect: { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 }, side: "bottom", align: "start", gap: 2, focus: false, id: "context-menu" });
    m.el.dataset.autoActive = ""; m.focus();
  });
}

/* ---------- boot ---------- */
/**
 * Starts the app (called by ../index.js): storage, toolbar, editor, global shortcuts, then the first
 * document. Which one: ?file=path in the address, else the file open last time (if it was in the storage
 * that is active now), else the untitled draft, else the welcome document (sample.js).
 *
 * An installed app (PWA) can also be launched with a Markdown file from the operating system; it opens as
 * an untitled document through the Launch Handler API.
 *
 * window.__editor exposes the view, the app object, the storage (and its backend classes) and getMarkdown()
 * for debugging from the browser console and for scripted browser checks (test/e2e.mjs); nothing in the
 * app depends on it.
 */
export async function boot() {
  applyTheme();
  await store.restore();
  buildToolbar();
  view = createEditor($("#editor"), "", app);
  app.view = view;
  window.__editor = { view, app, store, FolderBackend, LibraryBackend, getMarkdown: () => getMarkdown(view) };
  applyDocSettings();
  applyLock();
  document.body.append(outline.el);
  outline.setOpen(!!settings.outline);
  startSync();
  setupDrop();
  setupContextMenu();
  // App shortcuts that must work while focus is outside the editor (toolbar, body, the find panel)
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return; // the editor's own shortcut already handled it
    if (e.key === "F2" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !dialogOpen()) { e.preventDefault(); app.rename(); return; }
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey && e.code !== "KeyF") return;
    const k = e.key.toLowerCase();
    // While a dialog is open, these shortcuts would open a second dialog or act on the page behind it.
    // Save, Open and Print are still kept from the browser, which would otherwise show its own dialogs.
    if (dialogOpen()) { if (k === "s" || k === "o" || k === "p") e.preventDefault(); return; }
    if (k === "s") { e.preventDefault(); app.save(); }
    else if (k === "o") { e.preventDefault(); app.openFiles(); }
    else if (k === "p") { e.preventDefault(); app.exportAs("pdf"); }
    else if (k === "f" && !e.altKey && !e.target.closest?.(".find-panel")) { e.preventDefault(); openFind(view); }
    else if (k === "l" && e.shiftKey && !e.altKey) { e.preventDefault(); app.toggleLock(); }
    // a locked editor has no focus to select within, so Select all is done here (not inside text fields)
    else if (k === "a" && !e.shiftKey && !e.altKey && app.locked && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); selectAll(); }
  });
  // Data safety: the draft is written at once when the tab is hidden, closed or frozen, instead of
  // after the usual pause in typing.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushDraft(); });
  window.addEventListener("pagehide", flushDraft);
  // Unexpected errors: logged, the draft secured, and the user told once (not for every repeat).
  let lastErrorAt = 0;
  const onError = (err) => {
    const msg = String((err && err.message) || err || "");
    if (!msg || /ResizeObserver loop|Script error\.?$/i.test(msg)) return; // browser noise, not a failure
    console.error("Unexpected error", err);
    flushDraft();
    if (Date.now() - lastErrorAt < 10000) return;
    lastErrorAt = Date.now();
    toast("Something went wrong: " + msg.slice(0, 160) + ". Your text is kept as a draft in this browser.", { kind: "error", timeout: 8000 });
  };
  window.addEventListener("error", (e) => onError(e.error || e.message));
  window.addEventListener("unhandledrejection", (e) => onError(e.reason));
  // A new version was deployed and its service worker took over (see index.js): offer a reload, with the
  // draft secured first so nothing typed is lost.
  window.addEventListener("mde:update", () => {
    toast("A new version of the editor is available.", { timeout: 60000, action: { label: "Reload", run: () => { flushDraft(); location.reload(); } } });
  });
  // A document renamed in another tab: follow it if it is the one open here.
  if (filesChannel) filesChannel.onmessage = (e) => {
    const m = e.data || {};
    // the other tab's text is only up to date with the renamed file if it was based on the same version
    if (m.type === "saved" && m.store === store.id && m.path === doc.path && m.mtime !== doc.mtime) checkOutside();
    if (m.type === "renamed" && m.store === store.id && followRename(m.from, m.to, m.fromMtime != null && doc.mtime === m.fromMtime ? m.mtime : undefined)) toast("This document was renamed to “" + m.to + "” in another tab.");
  };
  // Drafts cleared by earlier versions were stored as "null"; remove those leftovers.
  for (const k of localKeys("draft:")) if (load(k, undefined) === null) saveLocal(k, null);
  $("#scroller").addEventListener("mousedown", (e) => {
    // Clicking the empty page below the text puts the caret at the end. Only a left click on the page
    // itself, below the last block, counts. It must not fire for the scrollbar (which belongs to
    // #scroller, so grabbing it used to throw the view to the end of the document), for the margins
    // beside the page, or for the gaps beside and above the text.
    if (app.locked || e.button !== 0 || e.target.id !== "page") return;
    if (e.clientY <= view.dom.getBoundingClientRect().bottom) return;
    e.preventDefault();
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)).scrollIntoView());
  });
  window.addEventListener("beforeunload", (e) => { if (doc.dirty && (doc.path || doc.handle)) { e.preventDefault(); e.returnValue = ""; } });

  const params = new URLSearchParams(location.search);
  const last = load("last", {}) || {};
  const want = params.get("file") || (last.store === store.id ? last.path : null);
  const untitled = load("draft:untitled", null);
  // The untitled draft comes back with the name it was given, as the kind of file that name says (a .txt
  // name opens as plain text), and, for a file opened from this computer, still tied to that file.
  const restoreUntitled = async () => {
    const meta = { path: null, savedMarkdown: "", ...(untitled.named && untitled.name ? { name: untitled.name, named: true } : {}) };
    if (untitled.handle) {
      const handle = await getMeta("openfile").catch(() => null);
      if (handle && handle.name === untitled.name) { meta.handle = handle; meta.mtime = untitled.base ?? null; if (untitled.clean) meta.savedMarkdown = null; }
    }
    const fmt = meta.name ? formatOf(meta.name) : null;
    if (fmt && fmt.mode === "text") Object.assign(meta, { mode: "text", format: fmt.id, eol: /\r\n/.test(untitled.markdown || "") ? "\r\n" : "\n" });
    setDocument(untitled.markdown || "", meta);
  };
  if (want) {
    await app.openPath(want, { skipConfirm: true });
    if (!doc.path && untitled) await restoreUntitled();
  }
  if (!doc.path && !want) {
    if (untitled && (untitled.markdown || untitled.named)) await restoreUntitled();
    else setDocument(SAMPLE, { path: null, name: SAMPLE_NAME, savedMarkdown: null });
  } else if (!doc.path && !untitled) setDocument(SAMPLE, { path: null, name: SAMPLE_NAME, savedMarkdown: null });

  if ("launchQueue" in window) {
    window.launchQueue.setConsumer(async (launch) => {
      const handle = launch.files && launch.files[0];
      if (handle) { try { openFileObject(await handle.getFile(), handle); } catch (e) { toast("Could not open the file: " + e.message, { kind: "error", timeout: 6000 }); } }
    });
  }
  document.body.classList.add("is-ready");
}
