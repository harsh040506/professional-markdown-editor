// File names and front matter: the rules a document name must meet (src/client/storage/common.js),
// the free-name suggestion used by Rename, and front matter kept exactly as written
// (src/shared/md.js, src/client/markdown.js). Pure modules, so this runs in Node.
//   node test/naming.mjs
import { checkDocPath, freePath, samePathIgnoringCase } from "../src/client/storage/common.js";
import { parseMarkdown, serializeMarkdown } from "../src/client/markdown.js";
import { createMarkdown, frontMatterFields } from "../src/shared/md.js";
import { createRenderer } from "../src/export/render.js";

const results = [];
const check = (name, ok, extra = "") => { results.push(!!ok); console.log((ok ? "ok   " : "FAIL ") + name + (ok || !extra ? "" : "  → " + extra)); };
const refuses = (p) => { try { checkDocPath(p); return false; } catch { return true; } };

/* ---------- names ---------- */
check("accepts a nested name", checkDocPath("notes/week 1.md") === "notes/week 1.md");
check("turns backslashes into /", checkDocPath("notes\\a.md") === "notes/a.md");
check("stores names in composed form (NFC)", checkDocPath("café.md") === "café.md");
for (const p of ["con.md", "CON.md", "notes/nul.txt", "lpt1.md", "com9.markdown", "aux"]) check("refuses the Windows device name " + p, refuses(p));
check("allows names that only start like a device name", !refuses("console.md") && !refuses("auxiliary.md"));
for (const p of ["notes./a.md", "notes /a.md"]) check("refuses a part ending in a dot or space: " + JSON.stringify(p), refuses(p));
check("refuses a part longer than 255 bytes", refuses("é".repeat(130) + ".md"));
check("refuses a hidden name", refuses(".secret.md"));
check("refuses climbing out of the folder", refuses("../a.md"));
check("refuses a name without a text extension", refuses("a.docx"));

check("free name: unchanged when not taken", freePath("a.md", ["b.md"]) === "a.md");
check("free name: adds -2", freePath("notes/a.md", ["notes/a.md"]) === "notes/a-2.md");
check("free name: ignores case and skips taken numbers", freePath("A.md", ["a.md", "a-2.md"]) === "A-3.md");
check("free name: keeps dots in the folder", freePath("v1.2/a.md", ["v1.2/a.md"]) === "v1.2/a-2.md");
check("same path ignoring case", samePathIgnoringCase("Notes/A.md", "notes/a.md") && !samePathIgnoringCase("a.md", "b.md"));

/* ---------- front matter ---------- */
const stable = (src) => serializeMarkdown(parseMarkdown(src));
const yaml = "---\ntitle: Trip notes\ntags: [travel, 2026]\ndate: 2026-12-11\n---\n\n# Day one\n\nText.\n";
check("YAML front matter is kept exactly", stable(yaml) === yaml, JSON.stringify(stable(yaml)));
check("front matter becomes one node at the top", parseMarkdown(yaml).firstChild.type.name === "front_matter");
const multi = "---\ntitle: \"Quoted: yes\"\nauthors:\n  - Ann\n  - Bo\nsummary: |\n  Two lines\n  of text\n---\n\nBody\n";
check("nested YAML is kept exactly", stable(multi) === multi, JSON.stringify(stable(multi)));
const toml = "+++\ntitle = \"Hugo page\"\ndraft = false\n+++\n\nBody\n";
check("TOML front matter (+++) is kept exactly", stable(toml) === toml, JSON.stringify(stable(toml)));
const dots = "---\ntitle: Ends with dots\n...\n\nBody\n";
check("YAML closed with ... is read", parseMarkdown(dots).firstChild.type.name === "front_matter");
const hr = "---\n\nNot front matter.\n\n---\n";
check("a leading thematic break is not front matter", parseMarkdown(hr).firstChild.type.name === "horizontal_rule");
const setext = "---\nJust a line\n---\n";
check("text between rules that is not a property is not front matter", parseMarkdown(setext).firstChild.type.name !== "front_matter");
check("front matter only at the very top", parseMarkdown("Intro\n\n---\ntitle: x\n---\n").firstChild.type.name !== "front_matter");
check("an unclosed block is not front matter", parseMarkdown("---\ntitle: x\n\nBody\n").firstChild.type.name !== "front_matter");
check("front matter round-trips twice", stable(stable(multi)) === multi);
const fields = frontMatterFields("title: 'My doc'\ntags: [a]\n# comment\nauthor: Ann");
check("reads simple fields", fields.title === "My doc" && fields.author === "Ann");
const html = createRenderer().render(yaml);
check("exports leave front matter out", !html.includes("title: Trip") && !html.includes("<>") && html.includes("Day one"), html.slice(0, 200));

const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
