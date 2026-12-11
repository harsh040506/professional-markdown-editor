/**
 * The file types the editor opens, in one list. Storage (which names may be saved, what folder mode
 * lists), the Open file picker, drag and drop, the installed app's file handlers (public/manifest.webmanifest,
 * checked by test/formats.mjs) and the app's open/save logic all read from here, instead of each keeping
 * its own extension pattern.
 *
 * Every format has one of three modes:
 *   markdown  edited as rich text and saved back as Markdown (.md, .markdown, .mdx)
 *   text      edited as plain text and saved back exactly as typed (.txt, .log)
 *   view      shown read-only as a rendered page (notebooks, tables, data and code files), which can be
 *             exported like any document and turned into a new Markdown document ("Convert to Markdown")
 * HTML files are opened by converting them to a new Markdown document straight away (mode "convert").
 *
 * No DOM here: this module also runs in Node (tests, and the MCP bridge).
 */

/**
 * @typedef {{id: string, label: string, mode: "markdown"|"text"|"view"|"convert", ext: string[],
 *            mime: string[], language?: string|Record<string,string>}} Format
 */
/** @type {Format[]} */
export const FORMATS = [
  { id: "markdown", label: "Markdown", mode: "markdown", ext: ["md", "markdown", "mdx"], mime: ["text/markdown", "text/x-markdown", "text/mdx"] },
  { id: "text", label: "Plain text", mode: "text", ext: ["txt", "log", "text"], mime: ["text/plain"] },
  { id: "notebook", label: "Jupyter notebook", mode: "view", ext: ["ipynb"], mime: ["application/x-ipynb+json"] },
  { id: "table", label: "Table", mode: "view", ext: ["csv", "tsv"], mime: ["text/csv", "text/tab-separated-values"] },
  { id: "data", label: "Data", mode: "view", ext: ["json", "jsonc", "yaml", "yml", "toml", "xml"], mime: ["application/json", "application/yaml", "application/toml", "application/xml", "text/xml"],
    language: { json: "json", jsonc: "json", yaml: "yaml", yml: "yaml", toml: "ini", xml: "xml" } },
  { id: "code", label: "Code", mode: "view",
    ext: ["py", "js", "mjs", "cjs", "jsx", "ts", "tsx", "sql", "sh", "bash", "zsh", "ps1", "css", "scss", "less", "c", "h", "cpp", "cc", "hpp", "cs",
      "java", "kt", "go", "rs", "rb", "php", "swift", "r", "lua", "pl", "ini", "cfg", "conf", "diff", "patch", "graphql", "tex", "makefile"],
    mime: ["text/x-python", "text/javascript", "text/x-sql", "text/x-sh", "text/css", "text/x-c", "text/x-java-source"],
    language: { py: "python", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", sql: "sql",
      sh: "bash", bash: "bash", zsh: "bash", ps1: "powershell", css: "css", scss: "scss", less: "less", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp",
      cs: "csharp", java: "java", kt: "kotlin", go: "go", rs: "rust", rb: "ruby", php: "php", swift: "swift", r: "r", lua: "lua", pl: "perl",
      ini: "ini", cfg: "ini", conf: "ini", diff: "diff", patch: "diff", graphql: "graphql", tex: "latex", makefile: "makefile" } },
  { id: "html", label: "Web page", mode: "convert", ext: ["html", "htm"], mime: ["text/html"] }
];

const BY_EXT = new Map();
for (const f of FORMATS) for (const e of f.ext) BY_EXT.set(e, f);

/** The extension of a file name, lower-case, without the dot ("Notes.MD" -> "md"; "Makefile" -> "makefile"). */
export function extOf(name) {
  const base = String(name || "").split("/").pop();
  const m = /\.([^.]+)$/.exec(base);
  if (m) return m[1].toLowerCase();
  return base.toLowerCase() === "makefile" ? "makefile" : "";
}
/** The format for a file name, or null when the editor does not open that type. */
export function formatOf(name) { return BY_EXT.get(extOf(name)) || null; }
/** The highlight.js language for a data or code file ("" when there is none). */
export function languageOf(name) {
  const f = formatOf(name);
  if (!f || !f.language) return "";
  return typeof f.language === "string" ? f.language : f.language[extOf(name)] || "";
}
/** True for files that are edited and saved in their own format (Markdown and plain text). */
export const isEditable = (name) => { const f = formatOf(name); return !!f && (f.mode === "markdown" || f.mode === "text"); };
/** True for files the editor can open in any mode. */
export const isOpenable = (name) => !!formatOf(name);
/** Every extension the editor opens, with dots, for a file input's accept attribute. */
export const ACCEPT = [...BY_EXT.keys()].map((e) => "." + e).join(",");
/** The extensions that can be saved, for messages ("Save as a .md, .markdown, .mdx, .txt … file"). */
export const SAVE_EXT = FORMATS.filter((f) => f.mode === "markdown" || f.mode === "text").flatMap((f) => f.ext);
/** Removes a known extension from a name ("notes.md" -> "notes"); other names are returned as they are. */
export const stripKnownExt = (name) => (formatOf(name) && /\.[^.]+$/.test(name) ? name.replace(/\.[^.]+$/, "") : name);
/**
 * The installed app's file handlers (manifest "file_handlers"): one entry, keyed by each format's main
 * MIME type, so the operating system offers the app for every type it opens. The manifest is kept
 * in step with this by test/formats.mjs.
 */
export function manifestFileHandlers() {
  const accept = {};
  for (const f of FORMATS) accept[f.mime[0]] = f.ext.map((e) => "." + e);
  return [{ action: "./", accept }];
}
