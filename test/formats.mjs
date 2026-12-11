// Opening files that are not Markdown: the file type list (src/shared/formats.js), the converters for
// notebooks, tables, data and code files (src/shared/convert.js), plain-text documents
// (src/client/editor/plugins.js) and the installed app's file handlers. Pure modules, so this runs in Node.
//   node test/formats.mjs
import { readFileSync } from "node:fs";
import { EditorState } from "prosemirror-state";
import { FORMATS, formatOf, languageOf, isEditable, isOpenable, extOf, stripKnownExt, ACCEPT, manifestFileHandlers } from "../src/shared/formats.js";
import { fenceFor, fenced, stripAnsi, parseDelimited, tableToMarkdown, notebookToMarkdown, codeToMarkdown } from "../src/shared/convert.js";
import { textDoc, getText, textModePlugin } from "../src/client/editor/plugins.js";
import { parseMarkdown, serializeMarkdown } from "../src/client/markdown.js";
import { checkDocPath } from "../src/client/storage/common.js";
import { createRenderer } from "../src/export/render.js";
import { schema } from "../src/client/schema.js";

let failed = 0, total = 0;
const check = (name, ok, extra = "") => { total++; if (!ok) failed++; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  → " + extra)); };
const stable = (md) => { const a = serializeMarkdown(parseMarkdown(md)); return serializeMarkdown(parseMarkdown(a)) === a; };

/* ---------- the file type list ---------- */
check("Markdown types", ["a.md", "a.MARKDOWN", "a.mdx"].every((n) => formatOf(n).mode === "markdown"));
check("plain text types", ["a.txt", "a.log"].every((n) => formatOf(n).mode === "text"));
check("view types", ["a.ipynb", "a.csv", "a.tsv", "a.json", "a.yaml", "a.toml", "a.xml", "a.py", "a.ts"].every((n) => formatOf(n).mode === "view"));
check("web pages convert", formatOf("a.html").mode === "convert" && formatOf("a.htm").mode === "convert");
check("unknown types are refused", formatOf("a.docx") === null && !isOpenable("photo.png") && !isOpenable("README"));
check("Makefile has no extension but is code", formatOf("Makefile").id === "code" && extOf("src/Makefile") === "makefile");
check("languages for highlighting", languageOf("a.py") === "python" && languageOf("a.yml") === "yaml" && languageOf("a.tsx") === "typescript" && languageOf("a.txt") === "");
check("only Markdown and text are edited", isEditable("a.md") && isEditable("a.txt") && !isEditable("a.csv") && !isEditable("a.html"));
check("every extension belongs to one type", new Set(FORMATS.flatMap((f) => f.ext)).size === FORMATS.flatMap((f) => f.ext).length);
check("the file picker accepts every type", FORMATS.every((f) => f.ext.every((e) => ACCEPT.split(",").includes("." + e))));
check("strips a known extension only", stripKnownExt("notes.md") === "notes" && stripKnownExt("data.v2.csv") === "data.v2" && stripKnownExt("a.docx") === "a.docx");
check("storage accepts .txt and .ipynb names", checkDocPath("logs/run.log") === "logs/run.log" && checkDocPath("nb/a.ipynb") === "nb/a.ipynb");

/* ---------- the installed app opens the same types ---------- */
{
  const manifest = JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
  check("manifest file handlers match the type list", JSON.stringify(manifest.file_handlers) === JSON.stringify(manifestFileHandlers()), JSON.stringify(manifest.file_handlers));
  check("manifest reuses an open window", JSON.stringify(manifest.launch_handler) === JSON.stringify({ client_mode: ["focus-existing", "auto"] }));
}

/* ---------- code and data files ---------- */
check("fence is longer than backticks inside", fenceFor("a ```` b") === "`````" && fenceFor("plain") === "```");
check("code file as one block", codeToMarkdown("x = 1\n", "python") === "```python\nx = 1\n```\n");
{
  const tricky = "```js\nnot the end\n```\n";
  const md = fenced(tricky, "markdown") + "\n";
  const d = parseMarkdown(md);
  check("a file holding fences stays one block", d.childCount === 1 && d.firstChild.textContent === tricky.replace(/\n$/, ""), JSON.stringify(d.toJSON()).slice(0, 200));
}
check("strips terminal colours", stripAnsi("\u001b[1;31mred\u001b[0m and \u001b[2Kplain") === "red and plain");

/* ---------- CSV and TSV ---------- */
check("parses quotes, commas and line breaks", JSON.stringify(parseDelimited('a,b\n"x, y","say ""hi""\nthere"\r\n1,2', ",")) === JSON.stringify([["a", "b"], ["x, y", 'say "hi"\nthere'], ["1", "2"]]));
check("parses tabs", JSON.stringify(parseDelimited("a\tb\n1\t2\n", "\t")) === JSON.stringify([["a", "b"], ["1", "2"]]));
{
  const r = tableToMarkdown("name,score\nAda,3\nBo|b,4\n", ",");
  const d = parseMarkdown(r.markdown);
  check("CSV becomes a table", d.firstChild.type.name === "table" && r.rows === 2, r.markdown);
  check("a | inside a cell stays in its cell", d.firstChild.lastChild.firstChild.textContent === "Bo|b" && d.firstChild.lastChild.childCount === 2, r.markdown);
  const big = tableToMarkdown("n\n" + Array.from({ length: 30 }, (_, i) => i).join("\n"), ",", { maxRows: 10 });
  check("long tables show the first rows and say so", big.shown === 10 && big.rows === 30 && /first 10 of 30 rows/.test(big.markdown));
  check("ragged rows are padded", parseMarkdown(tableToMarkdown("a,b,c\n1\n", ",").markdown).firstChild.lastChild.childCount === 3);
  check("an empty file says so", /empty/.test(tableToMarkdown("", ",").markdown));
}

/* ---------- notebooks ---------- */
{
  const text = readFileSync(new URL("./fixtures/notebook.ipynb", import.meta.url), "utf8");
  const { markdown, language, cells } = notebookToMarkdown(text);
  check("notebook language and cells", language === "python" && cells === 6);
  check("Markdown cells as written", markdown.startsWith("# Sales review\n\nNumbers for **Q3**"));
  check("attachments become images", /!\[logo\]\(data:image\/png;base64,/.test(markdown));
  check("code cells in the notebook's language", markdown.includes("```python\nimport pandas as pd\nprint('loaded')\n```"));
  check("stream outputs are merged and colours stripped", markdown.includes("```text\nloaded\nready\n```"));
  check("images from outputs", /!\[output\]\(data:image\/png;base64,/.test(markdown));
  check("HTML tables fall back to text without a browser", markdown.includes("region  sales"));
  check("errors fold into a details block", /<details><summary>Error: ZeroDivisionError: division by zero<\/summary>/.test(markdown) && !markdown.includes("\u001b"));
  check("interactive outputs get a note", /interactive outputs/.test(markdown));
  check("raw cells as text", markdown.includes("```text\nraw text\n```"));
  const noCode = notebookToMarkdown(text, { code: false }).markdown;
  check("hide code cells", !noCode.includes("import pandas") && noCode.includes("loaded"));
  const noOut = notebookToMarkdown(text, { outputs: false }).markdown;
  check("hide outputs", noOut.includes("import pandas") && !noOut.includes("ZeroDivisionError") && !noOut.includes("![output]"));
  check("notebook Markdown is stable in the editor", stable(markdown));
  const html = createRenderer().render(markdown);
  check("notebook images survive export", (html.match(/<img[^>]+src="data:image\/png/g) || []).length === 2, html.slice(0, 300));
  let threw = false; try { notebookToMarkdown("{}"); } catch { threw = true; }
  check("refuses JSON that is not a notebook", threw);
  const v3 = notebookToMarkdown({ nbformat: 3, metadata: { language: "julia" }, worksheets: [{ cells: [{ cell_type: "heading", level: 2, source: "Old" }, { cell_type: "code", input: "1+1", outputs: [{ output_type: "pyout", text: "2" }] }] }] });
  check("old notebooks (v3) open too", v3.markdown.includes("## Old") && v3.markdown.includes("1+1"), v3.markdown);
}

/* ---------- plain-text documents ---------- */
{
  const text = "line one\n\n  indented *not bold*\n# not a heading\n";
  const d = textDoc(text);
  check("plain text is one block", d.childCount === 1 && d.attrs.mode === "text" && d.firstChild.type.spec.code);
  check("plain text comes back exactly", getText(d) === text);
  check("Windows line endings are read as lines", getText(textDoc("a\r\nb")) === "a\nb");
  const state = EditorState.create({ doc: d, schema, plugins: [textModePlugin()] });
  const tr = state.tr.insert(state.doc.content.size, schema.nodes.paragraph.create());
  check("plain text refuses a second block", state.applyTransaction(tr).state.doc.childCount === 1);
  const typed = state.apply(state.tr.insertText("x", 1));
  check("typing in plain text works", getText(typed.doc) === "x" + text);
}

console.log(`\n${total - failed}/${total} passed`);
if (failed) process.exit(1);
