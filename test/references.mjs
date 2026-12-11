// Reference links, footnotes, callouts and the table of contents: kept as written when a file is opened
// and saved, the editing commands that add them, and how the exports draw them.
//   node test/references.mjs
import { EditorState, TextSelection } from "prosemirror-state";
import { parseMarkdown, serializeMarkdown } from "../src/client/markdown.js";
import { insertFootnote, insertCallout, insertToc, nextFootnoteLabel } from "../src/client/editor/commands.js";
import { headingsOf } from "../src/client/editor/toc.js";
import { createRenderer } from "../src/export/render.js";
import { calloutLabel, calloutFamily, definedLabels, normalizeLabel } from "../src/shared/md.js";
import { schema } from "../src/client/schema.js";

let failed = 0, total = 0;
const check = (name, ok, extra = "") => { total++; if (!ok) failed++; console.log((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  → " + extra)); };
const rt = (md) => serializeMarkdown(parseMarkdown(md));
const same = (name, md) => { const out = rt(md); check(name, out === md, JSON.stringify(out)); };

function stateAt(md, marker) {
  const doc = parseMarkdown(md);
  let pos = null;
  doc.descendants((n, p) => { if (pos == null && n.isText && n.text.includes(marker)) pos = p + n.text.indexOf(marker) + marker.length; });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}
function run(state, cmd) {
  let next = state;
  const ok = cmd(state, (tr) => { next = state.apply(tr); });
  return [ok, serializeMarkdown(next.doc), next];
}

/* ---------- kept as written ---------- */
same("a shortcut reference link", "See [the guide].\n\n[the guide]: https://example.com/guide\n");
same("a full reference link", "See [the docs][api].\n\n[api]: https://example.com/api \"API\"\n");
same("a collapsed reference link", "See [API][].\n\n[api]: https://example.com/api\n");
same("definitions at the top stay at the top", "[a]: https://a.example\n\nLink [a].\n");
same("brackets that are not a link stay as typed", "See [x] here.\n");
same("a footnote reference without a footnote stays as typed", "A note[^9] here.\n");
same("footnotes on consecutive lines stay together", "Text[^1][^2]\n\n[^1]: one\n[^2]: two\n");
same("a footnote with two paragraphs", "Claim.[^n]\n\n[^n]: First.\n\n    Second.\n");
same("a GitHub callout", "> [!WARNING]\n> Be careful.\n");
same("a callout with only its marker", "> [!NOTE]\n");
same("an Obsidian callout with a fold and a title", "> [!tip]- Read this\n> Hidden at first.\n");
same("[[toc]]", "# A\n\n[[toc]]\n\n## B\n");
same("[TOC]", "[TOC]\n\n# A\n");

/* ---------- editing reference links ---------- */
{
  const doc = parseMarkdown("See [guide].\n\n[guide]: https://example.com\n");
  // change the link's text: "guide" -> "manual", keeping the link mark
  let pos = null;
  doc.descendants((n, p) => { if (pos == null && n.isText && n.text === "guide") pos = p; });
  const s = EditorState.create({ doc });
  const link = doc.nodeAt(pos).marks.find((m) => m.type === schema.marks.link);
  const tr = s.tr.replaceWith(pos, pos + 5, schema.text("manual", [link]));
  const out = serializeMarkdown(s.apply(tr).doc);
  check("renamed text keeps the reference as [text][label]", out === "See [manual][guide].\n\n[guide]: https://example.com\n", JSON.stringify(out));
}
{
  const doc = parseMarkdown("See [guide].\n\n[guide]: https://example.com\n");
  const s = EditorState.create({ doc });
  const last = doc.lastChild; // the definitions block
  const out = serializeMarkdown(s.apply(s.tr.delete(doc.content.size - last.nodeSize, doc.content.size)).doc);
  check("deleting the definitions turns references into inline links", out === "See [guide](https://example.com).\n", JSON.stringify(out));
}
check("definedLabels normalises labels", definedLabels("[The  Guide]: x\n[b]: y").has(normalizeLabel("the guide")));

/* ---------- footnotes ---------- */
{
  const [ok, out, s] = run(stateAt("A claim.\n", "claim"), insertFootnote);
  check("inserts a footnote reference and its text at the end", ok && out === "A claim[^1].\n\n[^1]:\n", JSON.stringify(out));
  const typed = serializeMarkdown(s.apply(s.tr.insertText("Source.")).doc);
  check("typing fills in the footnote", typed === "A claim[^1].\n\n[^1]: Source.\n", JSON.stringify(typed));
  check("the cursor moves into the footnote's text", s.selection.$from.node(1).type === schema.nodes.footnote_def);
}
{
  const [ok, out] = run(stateAt("One[^1] and two.\n\n[^1]: First.\n", "two"), insertFootnote);
  check("the next footnote is numbered after the last and kept with it", ok && /^One\[\^1\] and two\[\^2\]\.\n\n\[\^1\]: First\.\n\[\^2\]:/.test(out), JSON.stringify(out));
}
check("nextFootnoteLabel skips named labels", nextFootnoteLabel(parseMarkdown("a[^3] b[^note]\n\n[^3]: x\n[^note]: y\n")) === "4");
check("no footnotes inside code", run(stateAt("```\ncode\n```\n", "code"), insertFootnote)[0] === false);

/* ---------- callouts ---------- */
{
  const [ok, out] = run(stateAt("Remember this.\n", "Remember"), insertCallout("TIP"));
  check("turns a paragraph into a callout", ok && out === "> [!TIP]\n> Remember this.\n", JSON.stringify(out));
}
{
  const [, out] = run(stateAt("> [!TIP]\n> Remember this.\n", "Remember"), insertCallout("WARNING"));
  check("changes a callout's type", out === "> [!WARNING]\n> Remember this.\n", JSON.stringify(out));
}
{
  const [, out] = run(stateAt("> [!TIP]\n> Remember this.\n", "Remember"), insertCallout("TIP"));
  check("choosing the same type again makes it a plain quote", out === "> Remember this.\n", JSON.stringify(out));
}
check("callout labels", calloutLabel({ type: "NOTE" }) === "Note" && calloutLabel({ type: "tip", title: "Hey" }) === "Hey");
check("Obsidian types map to GitHub's colours", calloutFamily({ type: "danger" }) === "caution" && calloutFamily({ type: "INFO" }) === "note" && calloutFamily({ type: "unknown" }) === "note");

/* ---------- table of contents ---------- */
{
  const [ok, out] = run(stateAt("# Title\n\nIntro\n", "Intro"), insertToc);
  check("inserts [[toc]]", ok && out.includes("\n[[toc]]\n"), JSON.stringify(out));
}
{
  const hs = headingsOf(parseMarkdown("# A\n\ntext\n\n## B\n\n> ### C\n\n```\n# not a heading\n```\n\n#\n"));
  check("headingsOf lists headings in order, skipping code and empty ones", hs.map((h) => h.level + h.text).join(",") === "1A,2B,3C", JSON.stringify(hs));
}

/* ---------- exports ---------- */
{
  const html = createRenderer().render("# Top\n\n[[toc]]\n\n## Part one\n\nSee[^1].\n\n> [!CAUTION]\n> Hot.\n\n[^1]: The note.\n");
  check("HTML: footnote reference links to its note", html.includes('<sup class="footnote-ref"><a href="#fn-1" id="fnref-1">1</a></sup>'), html);
  check("HTML: the note links back", html.includes('<div class="footnote" id="fn-1"><a class="footnote-num" href="#fnref-1">1</a>'), html);
  check("HTML: callout box with its heading", html.includes('<blockquote class="callout" data-callout="caution"><div class="callout-title">Caution</div>'), html);
  check("HTML: table of contents links to the headings", html.includes('<a href="#top">Top</a><ul><li><a href="#part-one">Part one</a>'), html);
  check("HTML: link definitions are not shown", !createRenderer().render("[a]: https://x.example\n\n[a]\n").includes("https://x.example\n"));
  check("HTML: mathml output for the clipboard", createRenderer({ math: "mathml" }).render("$x$").includes("<math") && !createRenderer({ math: "mathml" }).render("$x$").includes("katex-html"));
}

console.log(`${total - failed}/${total} passed`);
if (failed) process.exit(1);
