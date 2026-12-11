/**
 * Markdown -> HTML for the PDF and HTML exports (wrapped into a full page by page.js).
 *
 * Produces the same structure and class names the editor's node views draw (code-block, math-block,
 * details, task-item …), so one stylesheet (styles/doc.css) styles the editor and every export the same
 * way. Pure functions: they run in the browser and in Node (test/export.mjs). Math and code colours are
 * rendered here. Mermaid needs a DOM, so the caller draws the diagrams first (export/browser.js) and
 * passes the SVG in; they are placed in document order.
 *
 * Security: html_raw blocks and unknown inline HTML stay escaped (see shared/md.js), KaTeX runs with
 * trust: false, and external links get rel="noopener noreferrer".
 */
import { createMarkdown, calloutLabel, calloutFamily } from "../shared/md.js";
import { renderMath } from "../shared/math.js";
import { highlightCode, langLabel, normalizeLang, escapeCode } from "../shared/highlight.js";
import { icon } from "../client/ui/icons.js";

// Escapes text for HTML text and double-quoted attributes.
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/**
 * Heading id for #anchor links, following GitHub's rules: lower case, punctuation removed (letters and
 * digits of any script kept), spaces to hyphens. Must stay identical to slugify in client/app/main.js.
 * Also used by docx.js for Word bookmarks.
 * @example slugify("Step 2: Install") === "step-2-install"
 */
export function slugify(s) { return s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s/g, "-"); }

// A list is loose (blank lines between items, drawn with more spacing) when any of its own paragraphs is
// not hidden; nested lists are skipped. Mirrors listIsTight in client/markdown.js.
function looseList(tokens, idx) {
  let depth = 0;
  for (let i = idx + 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (/_list_open$/.test(t.type)) depth++;
    else if (/_list_close$/.test(t.type)) { if (depth === 0) return false; depth--; }
    else if (t.type === "paragraph_open" && depth === 0 && !t.hidden) return true;
  }
  return false;
}

/**
 * Creates a renderer with the export's options.
 *
 * @param {{resolveImage?: (src: string) => string, details?: "expanded"|"collapsed"|"source",
 *          interactive?: boolean, diagrams?: ({svg: {light: string, dark?: string}}|{error: string})[]}} [options]
 *        resolveImage maps a Markdown image src to the URL used in the output (a blob: or data: URL).
 *        details: "expanded" shows section contents, "collapsed" only summaries, anything else follows
 *        each section's own `open`. interactive makes section toggles keyboard-focusable buttons (the
 *        HTML export adds the script that toggles them). diagrams: one entry per Mermaid block, in
 *        document order, as SVG markup (light and optionally dark variant) or an error message; blocks
 *        without an entry are shown as code. math: KaTeX output, "htmlAndMathml" (needs KaTeX's stylesheet)
 *        or "mathml" (for the clipboard, where no stylesheet goes along).
 * @returns {{render(markdown: string): string, md: MarkdownIt}} render() returns the body HTML; each call
 *          starts heading ids and diagram numbering afresh, so a renderer can be reused
 */
export function createRenderer({ resolveImage = (s) => s, details = "expanded", interactive = false, diagrams = [], math = "htmlAndMathml" } = {}) {
  const md = createMarkdown();
  const r = md.renderer.rules;
  const usedSlugs = new Map();
  let diagramIndex = 0;

  // Equations: KaTeX HTML + MathML. A formula that does not parse is shown as its TeX source in red,
  // with the error as a tooltip, instead of failing the export.
  r.math_inline = (tokens, i) => {
    const t = tokens[i], display = !!(t.meta && t.meta.display);
    const out = renderMath(t.content, display, math);
    const inner = out.error ? `<span class="math-error" title="${esc(out.error)}">${esc(t.content)}</span>` : out.html;
    return `<span class="math-inline${display ? " is-display" : ""}">${inner}</span>`;
  };
  r.math_block = (tokens, i) => {
    const t = tokens[i];
    const out = renderMath(t.content, true, math);
    const inner = out.error ? `<div class="math-error">${esc(t.content)}</div>` : out.html;
    return `<div class="math-block">${inner}</div>\n`;
  };
  // Code blocks. Mermaid fences become the diagram drawn by the caller: SVG for the light theme and, in the
  // HTML export, the dark theme too (export.css shows the matching one). Blocks of up to 24 lines get
  // is-short, which export.css uses to keep them on one page in PDFs.
  const code = (tokens, i) => {
    const t = tokens[i];
    const lang = t.type === "fence" ? (t.info || "").trim().split(/\s+/)[0] : "";
    const text = t.content.replace(/\n$/, "");
    if (normalizeLang(lang) === "mermaid") {
      const d = diagrams[diagramIndex++];
      if (d && d.svg) return `<div class="diagram"><div class="d-light">${d.svg.light}</div>${d.svg.dark ? `<div class="d-dark">${d.svg.dark}</div>` : ""}</div>\n`;
      if (d && d.error) return `<div class="diagram"><div class="math-error">Diagram error: ${esc(d.error)}</div></div>\n`;
    }
    const hl = highlightCode(text, lang);
    const body = hl.html != null ? hl.html : escapeCode(text);
    const label = lang ? langLabel(lang) : "";
    const short = text.split("\n").length <= 24 ? " is-short" : "";
    return `<div class="code-block${short}" data-language="${esc(normalizeLang(lang) || hl.language || "")}">${label ? `<span class="code-label">${esc(label)}</span>` : ""}<pre><code class="hljs">${body}</code></pre></div>\n`;
  };
  r.fence = code;
  r.code_block = code;
  // Front matter is metadata for other tools (static-site generators, note apps), not part of the page.
  r.front_matter = () => "";
  r.html_raw = (tokens, i) => `<pre class="html-raw"><code>${esc(tokens[i].content.replace(/\n$/, ""))}</code></pre>\n`;

  // Collapsible sections, drawn like the editor's DetailsView: arrow, summary, body.
  r.details_open = (tokens, i) => {
    const open = details === "expanded" ? true : details === "collapsed" ? false : !!(tokens[i].meta && tokens[i].meta.open);
    return `<div class="details" data-open="${open}"><span class="details-toggle"${interactive ? ' role="button" tabindex="0" aria-label="Show or hide"' : ""}>${icon("ChevronRight", 16)}</span><div class="details-inner">`;
  };
  r.details_close = () => "</div></div>\n";
  r.details_summary_open = () => '<div class="details-summary">';
  r.details_summary_close = () => "</div>";
  r.details_body_open = () => '<div class="details-content">';
  r.details_body_close = () => "</div>";

  // Lists. Checklists get the same checkbox markup as the editor (a tick icon, styled by data-checked).
  r.task_list_open = (tokens, i) => `<ul class="task-list"${looseList(tokens, i) ? " data-loose" : ""}>\n`;
  r.task_list_close = () => "</ul>\n";
  r.task_item_open = (tokens, i) => {
    const c = !!(tokens[i].meta && tokens[i].meta.checked);
    return `<li class="task-item" data-checked="${c}"><span class="task-check">${icon("Check", 14, 2.4)}</span><div class="task-body">`;
  };
  r.task_item_close = () => "</div></li>\n";
  r.bullet_list_open = (tokens, i) => `<ul${looseList(tokens, i) ? " data-loose" : ""}>\n`;
  r.ordered_list_open = (tokens, i) => {
    const start = tokens[i].attrGet("start");
    return `<ol${start && start !== "1" ? ` start="${esc(start)}"` : ""}${looseList(tokens, i) ? " data-loose" : ""}>\n`;
  };

  // Tables, wrapped for horizontal scrolling; column alignment as data-align (styled in doc.css).
  r.table_open = () => '<div class="tableWrapper"><table>\n';
  r.table_close = () => "</table></div>\n";
  const cell = (tag) => (tokens, i) => {
    const m = /text-align:\s*(left|center|right)/.exec(tokens[i].attrGet("style") || "");
    return `<${tag}${m ? ` data-align="${m[1]}"` : ""}>`;
  };
  r.th_open = cell("th");
  r.td_open = cell("td");

  r.hr = () => "<hr>\n";
  // Headings get ids for #anchor links and the PDF outline (set by headingIds before rendering).
  r.heading_open = (tokens, i) => `<${tokens[i].tag} id="${esc(tokens[i].meta.id)}">`;

  // [[toc]]: a nested list of links to the headings, three levels from the shallowest one, like the editor.
  r.toc = (tokens, i, opts, env) => {
    const hs = env.headings || [];
    if (!hs.length) return "";
    const top = Math.min(...hs.map((h) => h.level));
    let html = '<nav class="toc"><div class="toc-title">Contents</div>', depth = -1;
    for (const h of hs) {
      if (h.level - top > 2) continue;
      const d = Math.min(h.level - top, depth + 1); // a skipped level nests one step, not two
      if (d > depth) html += "<ul>";
      else html += "</li>" + "</ul></li>".repeat(depth - d);
      depth = d;
      html += `<li><a href="#${esc(h.id)}">${esc(h.text)}</a>`;
    }
    html += "</li>" + "</ul></li>".repeat(depth) + "</ul></nav>\n";
    return html;
  };

  // Callouts ("> [!NOTE]"): a coloured box with its heading, styled by doc.css like the editor's.
  r.blockquote_open = (tokens, i) => {
    const c = tokens[i].meta && tokens[i].meta.callout;
    if (!c) return "<blockquote>\n";
    return `<blockquote class="callout" data-callout="${calloutFamily(c)}"><div class="callout-title">${esc(calloutLabel(c))}</div>\n`;
  };

  // Footnotes: a raised number linking to the note, and the note linking back. Numbered in the order
  // they are first referred to; the notes stay where they are written (usually the end of the file).
  r.footnote_ref = (tokens, i, opts, env) => {
    const n = tokens[i].meta.n;
    const seen = env.footnoteRefs || (env.footnoteRefs = new Map());
    const k = (seen.get(n) || 0) + 1;
    seen.set(n, k);
    return `<sup class="footnote-ref"><a href="#fn-${n}" id="fnref-${n}${k > 1 ? "-" + k : ""}">${n}</a></sup>`;
  };
  r.footnote_def_open = (tokens, i) => {
    const n = tokens[i].meta.n;
    return `<div class="footnote" id="fn-${n}"><a class="footnote-num" href="#fnref-${n}">${n}</a><div class="footnote-body">\n`;
  };
  r.footnote_def_close = () => "</div></div>\n";
  r.mark_open = () => "<mark>";
  r.mark_close = () => "</mark>";
  r.underline_open = () => "<u>";
  r.underline_close = () => "</u>";
  r.sub_open = () => "<sub>";
  r.sub_close = () => "</sub>";
  r.sup_open = () => "<sup>";
  r.sup_close = () => "</sup>";
  // Images: src passed through resolveImage; everything else is markdown-it's default rendering.
  const defaultImage = r.image;
  r.image = (tokens, i, opts, env, self) => {
    const t = tokens[i];
    t.attrSet("src", resolveImage(t.attrGet("src")));
    return defaultImage(tokens, i, opts, env, self);
  };
  // Web links open in a new tab in the HTML export; internal and relative links are left as they are.
  const defaultLink = r.link_open || ((tokens, i, opts, env, self) => self.renderToken(tokens, i, opts));
  r.link_open = (tokens, i, opts, env, self) => {
    const href = tokens[i].attrGet("href") || "";
    if (/^https?:/i.test(href)) { tokens[i].attrSet("target", "_blank"); tokens[i].attrSet("rel", "noopener noreferrer"); }
    return defaultLink(tokens, i, opts, env, self);
  };
  return {
    render: (markdown) => {
      usedSlugs.clear(); diagramIndex = 0;
      const env = {};
      const tokens = md.parse(markdown, env);
      env.headings = headingIds(tokens, usedSlugs);
      return md.renderer.render(tokens, md.options, env);
    },
    md
  };
}

/**
 * Gives every heading token an id (meta.id) for #anchor links: its slug, with -1, -2 … for repeated titles
 * like GitHub. Returns the headings in order for the table of contents.
 * @param {import("markdown-it").Token[]} tokens
 * @param {Map<string, number>} [used]
 * @returns {{level: number, text: string, id: string}[]}
 */
export function headingIds(tokens, used = new Map()) {
  const out = [];
  tokens.forEach((t, i) => {
    if (t.type !== "heading_open") return;
    const inl = tokens[i + 1];
    const text = inl.children ? inl.children.filter((c) => c.type === "text" || c.type === "code_inline").map((c) => c.content).join("") : inl.content;
    let id = slugify(text);
    const n = used.get(id) || 0;
    used.set(id, n + 1);
    if (n) id += "-" + n;
    t.meta = { ...(t.meta || {}), id };
    if (text.trim()) out.push({ level: +t.tag.slice(1), text: text.trim(), id });
  });
  return out;
}

/**
 * The Mermaid sources in a document, in order, so the exporters can draw the diagrams up front. Uses the
 * same tokens the renderers walk, so the numbering always agrees with theirs.
 * @param {import("markdown-it").Token[]} tokens  from createMarkdown().parse(markdown, {})
 * @returns {string[]}
 */
export function diagramSources(tokens) {
  const out = [];
  for (const t of tokens) if (t.type === "fence" && normalizeLang((t.info || "").trim().split(/\s+/)[0]) === "mermaid") out.push(t.content);
  return out;
}

/** Image sources in a document (distinct, in order), so the exporters can load them up front. */
export function imageSources(tokens) {
  const out = new Set();
  const walk = (ts) => ts.forEach((t) => { if (t.type === "image") out.add(t.attrGet("src")); if (t.children) walk(t.children); });
  walk(tokens);
  return [...out];
}
