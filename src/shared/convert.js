/**
 * Turns files that are not Markdown into Markdown, for the read-only views (notebooks, tables, data and
 * code files) and for "Convert to Markdown". The editor shows the result like any document, so the
 * exports (PDF, Word, HTML) work on these files without extra code.
 *
 * Pure functions with no DOM, except that notebook HTML tables use DOMParser when the browser has it
 * (in Node they fall back to the output's plain text). Used by the app and by test/formats.mjs.
 */

// A code fence longer than any run of backticks inside the text, so the text can never close it early.
export function fenceFor(text) {
  let longest = 2;
  for (const m of String(text).matchAll(/`{3,}/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(longest + 1);
}
// A fenced code block. `info` is the language (or "" for none).
export function fenced(text, info = "") {
  const body = String(text).replace(/\n+$/, "");
  const f = fenceFor(body);
  return f + (info || "") + "\n" + body + "\n" + f;
}
// Removes terminal colour and cursor codes (ESC [ … letter) that notebooks keep in their output text.
export const stripAnsi = (s) => String(s).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\u001b[()][AB012]/g, "");

/* ---------- code, data and plain text ---------- */
/**
 * A code or data file as one highlighted code block.
 * @param {string} text  the file's text
 * @param {string} language  highlight.js language id ("" for none)
 */
export function codeToMarkdown(text, language) { return fenced(text, language) + "\n"; }

/* ---------- CSV and TSV ---------- */
/**
 * Reads delimited text into rows of cells (RFC 4180: quoted fields may hold the separator, quotes as "",
 * and line breaks).
 * @param {string} text
 * @param {string} sep  "," or "\t"
 * @returns {string[][]}
 */
export function parseDelimited(text, sep) {
  const rows = [];
  let row = [], cell = "", quoted = false, i = 0;
  const s = String(text).replace(/^﻿/, "");
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === "") { quoted = true; i++; continue; }
    if (c === sep) { row.push(cell); cell = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += c; i++;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}
// A table cell's text in Markdown: pipes and backslashes escaped, line breaks as <br>-free spaces.
const cellText = (s) => String(s).replace(/\r?\n/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").trim();
/**
 * Delimited text as a Markdown table, first row as the header. Very long files show their first
 * `maxRows` rows, with a line saying how many there are.
 * @param {string} text
 * @param {"," | "\t"} sep
 * @param {{maxRows?: number}} [opts]
 * @returns {{markdown: string, rows: number, shown: number}}
 */
export function tableToMarkdown(text, sep, { maxRows = 2000 } = {}) {
  const rows = parseDelimited(text, sep);
  if (!rows.length) return { markdown: "*This table is empty.*\n", rows: 0, shown: 0 };
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r) => Array.from({ length: width }, (_, i) => cellText(r[i] ?? "") || " ");
  const head = pad(rows[0]);
  const body = rows.slice(1, maxRows + 1);
  const lines = ["| " + head.join(" | ") + " |", "|" + head.map(() => " --- ").join("|") + "|", ...body.map((r) => "| " + pad(r).join(" | ") + " |")];
  const total = rows.length - 1;
  const note = total > body.length ? "\n\n*Showing the first " + body.length.toLocaleString("en-US") + " of " + total.toLocaleString("en-US") + " rows.*" : "";
  return { markdown: lines.join("\n") + note + "\n", rows: total, shown: body.length };
}

/* ---------- Jupyter notebooks ---------- */
const src = (v) => (Array.isArray(v) ? v.join("") : v == null ? "" : String(v));
// Image types markdown-it accepts as data: links (it refuses data:image/svg+xml).
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// A long output is folded into a collapsible section so the page stays readable.
const FOLD_LINES = 40;
const details = (summary, body) => "<details><summary>" + summary.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c])) + "</summary>\n\n" + body + "\n\n</details>";

// An HTML table (pandas and friends) as a Markdown table, when the browser can parse HTML; else null.
function htmlTableToMarkdown(html) {
  if (typeof DOMParser === "undefined" || !/<table[\s>]/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table");
  if (!table) return null;
  const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
  if (!rows.length) return null;
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r) => Array.from({ length: width }, (_, i) => cellText(r[i] ?? "") || " ");
  return ["| " + pad(rows[0]).join(" | ") + " |", "|" + pad(rows[0]).map(() => " --- ").join("|") + "|", ...rows.slice(1).map((r) => "| " + pad(r).join(" | ") + " |")].join("\n");
}

// Plain text output as a code block, folded when long.
function textOutput(text, label) {
  const t = stripAnsi(text).replace(/\n+$/, "");
  if (!t) return "";
  const block = fenced(t, "text");
  const lines = t.split("\n").length;
  return lines > FOLD_LINES ? details(label + " (" + lines + " lines)", block) : block;
}

// One rich output (execute_result / display_data): the best representation Markdown can show.
function richOutput(data, notes) {
  for (const type of IMAGE_TYPES) if (data[type]) return "![output](data:" + type + ";base64," + src(data[type]).replace(/\s+/g, "") + ")";
  if (data["text/markdown"]) return src(data["text/markdown"]).trim();
  if (data["text/latex"]) {
    const t = src(data["text/latex"]).trim();
    return /^\$/.test(t) ? t : "$$\n" + t + "\n$$";
  }
  if (data["text/html"]) {
    const table = htmlTableToMarkdown(src(data["text/html"]));
    if (table) return table;
  }
  if (data["text/plain"]) return textOutput(src(data["text/plain"]), "Output");
  if (Object.keys(data).some((k) => /javascript|widget|plotly|bokeh|html/.test(k))) notes.add("interactive");
  return "";
}

/**
 * A Jupyter notebook (nbformat 4, or 3) as Markdown: Markdown cells as written, code cells as fenced
 * blocks in the notebook's language, outputs as text blocks, tables and images. Attachments in Markdown
 * cells are put in place. Interactive outputs (widgets, Plotly …) cannot be shown; a note says so.
 *
 * @param {string|object} input  the .ipynb text or its parsed JSON
 * @param {{code?: boolean, outputs?: boolean}} [opts]  leave out code cells or outputs (a report view)
 * @returns {{markdown: string, language: string, cells: number}}
 * @throws {Error} when the text is not a notebook
 */
export function notebookToMarkdown(input, { code = true, outputs = true } = {}) {
  let nb = input;
  if (typeof input === "string") {
    try { nb = JSON.parse(input); } catch { throw new Error("this is not a valid notebook (the file is not JSON)"); }
  }
  const cells = nb && (Array.isArray(nb.cells) ? nb.cells : nb.worksheets && nb.worksheets[0] && nb.worksheets[0].cells);
  if (!Array.isArray(cells)) throw new Error("this is not a Jupyter notebook (it has no cells)");
  const meta = nb.metadata || {};
  const language = String((meta.kernelspec && meta.kernelspec.language) || (meta.language_info && meta.language_info.name) || nb.language || "python").toLowerCase();
  const parts = [];
  const notes = new Set();
  for (const cell of cells) {
    const type = cell.cell_type;
    if (type === "markdown" || type === "heading") {
      let text = src(cell.source);
      if (type === "heading") text = "#".repeat(Math.min(6, cell.level || 1)) + " " + text;
      const att = cell.attachments || {};
      text = text.replace(/\(attachment:([^)\s]+)\)/g, (m, name) => {
        const a = att[decodeURIComponent(name)] || att[name];
        const t = a && IMAGE_TYPES.find((k) => a[k]);
        return t ? "(data:" + t + ";base64," + src(a[t]).replace(/\s+/g, "") + ")" : m;
      });
      if (text.trim()) parts.push(text.trim());
    } else if (type === "raw") {
      const text = src(cell.source);
      if (text.trim()) parts.push(fenced(text, "text"));
    } else if (type === "code") {
      const text = src(cell.source != null ? cell.source : cell.input);
      if (code && text.trim()) parts.push(fenced(text, language));
      if (!outputs) continue;
      let stream = "";
      const flush = () => { if (stream) { const o = textOutput(stream, "Output"); if (o) parts.push(o); stream = ""; } };
      for (const out of cell.outputs || []) {
        const kind = out.output_type;
        if (kind === "stream") { stream += src(out.text); continue; }
        flush();
        if (kind === "error" || kind === "pyerr") {
          const trace = stripAnsi((out.traceback || []).join("\n"));
          parts.push(details("Error: " + stripAnsi(src(out.ename)) + (out.evalue ? ": " + stripAnsi(src(out.evalue)).slice(0, 200) : ""), fenced(trace || src(out.evalue), "text")));
        } else if (kind === "execute_result" || kind === "display_data" || kind === "pyout") {
          const o = richOutput(out.data || out, notes);
          if (o) parts.push(o);
        }
      }
      flush();
    }
  }
  if (notes.has("interactive")) parts.push("*Some interactive outputs (widgets or charts) cannot be shown here.*");
  return { markdown: parts.join("\n\n") + "\n", language, cells: cells.length };
}
