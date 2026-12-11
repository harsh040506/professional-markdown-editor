// The MCP server (mcp/server.mjs): its tools on a scratch folder, its path checks, and the protocol over
// stdio as Claude Desktop and Claude Code speak it.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "../mcp/server.mjs";

let failed = 0, passed = 0;
const check = (name, ok, extra) => { if (ok) passed++; else { failed++; console.log("FAIL " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } };

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mde-mcp-"));
const outside = await fs.mkdtemp(path.join(os.tmpdir(), "mde-out-"));
await fs.mkdir(path.join(dir, "notes"));
await fs.mkdir(path.join(dir, "node_modules"));
await fs.mkdir(path.join(dir, ".git"));
await fs.writeFile(path.join(dir, "Plan.md"), "# Plan\n\nIntro.\n\n## Goals\n\n- one\n\n```md\n# not a heading\n```\n\n## Later\n\nLater text.\n");
await fs.writeFile(path.join(dir, "notes", "todo.txt"), "buy milk\ncall Sam\n");
await fs.writeFile(path.join(dir, "notes", "data.csv"), "a,b\n1,2\n");
await fs.writeFile(path.join(dir, "notes", "win.md"), "line one\r\nline two\r\n");
await fs.writeFile(path.join(dir, "node_modules", "x.md"), "skip");
await fs.writeFile(path.join(dir, ".git", "y.md"), "skip");
await fs.writeFile(path.join(dir, ".env"), "SECRET=1");
await fs.writeFile(path.join(outside, "secret.md"), "outside");
let linked = true;
try { await fs.symlink(outside, path.join(dir, "escape"), "dir"); await fs.symlink(path.join(outside, "secret.md"), path.join(dir, "link.md")); } catch { linked = false; }

const { handle } = createServer(dir);
let id = 0;
const call = async (name, args) => {
  const r = await handle({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } });
  return { ok: !r.result.isError, text: r.result.content[0].text, data: r.result.structuredContent };
};

let r = await call("list_documents", {});
const paths = r.data.documents.map((d) => d.path);
check("lists documents the editor opens", paths.includes("Plan.md") && paths.includes("notes/todo.txt") && paths.includes("notes/data.csv"), paths);
check("skips hidden, tool and dependency folders", !paths.some((p) => p.startsWith(".") || p.startsWith("node_modules")), paths);
r = await call("list_documents", { folder: "notes", contains: "TODO" });
check("filters by folder and text", r.data.documents.length === 1 && r.data.documents[0].path === "notes/todo.txt", r.data);

r = await call("read_document", { path: "Plan.md" });
check("reads a document with a version", r.ok && r.text.startsWith("# Plan") && /^\d+-\d+$/.test(r.data.version), r);
const v1 = r.data.version;
r = await call("read_document", { path: "Plan.md", start_line: 5, end_line: 7 });
check("reads a range of lines", r.text === "## Goals\n\n- one", r.text);

r = await call("get_outline", { path: "Plan.md" });
check("outline skips code blocks", r.data.headings.map((h) => h.text).join("|") === "Plan|Goals|Later" && r.data.headings[1].line === 5, r.data);

r = await call("search_documents", { query: "SAM" });
check("search is case-insensitive", r.data.matches.length === 1 && r.data.matches[0].path === "notes/todo.txt" && r.data.matches[0].line === 2, r.data);
r = await call("search_documents", { query: "^## ", regex: true });
check("regex search", r.data.matches.length === 2 && r.data.matches.every((m) => m.path === "Plan.md"), r.data);
r = await call("search_documents", { query: "(", regex: true });
check("a bad regex is a clear error", !r.ok && /regular expression/.test(r.text));

// path checks
for (const [p, why] of [["../x.md", "parent"], ["/etc/passwd", "absolute"], [".env", "hidden"], ["notes/../../x.md", "dot-dot"], ["con.md", "reserved"], ["a.exe", "type"]]) {
  r = await call("read_document", { path: p });
  check("refuses " + why + " paths", !r.ok, r.text);
}
if (linked) {
  r = await call("read_document", { path: "escape/secret.md" });
  check("refuses a link out of the folder", !r.ok && /outside/.test(r.text), r.text);
  r = await call("read_document", { path: "link.md" });
  check("refuses a file link out of the folder", !r.ok && /outside/.test(r.text), r.text);
  r = await call("create_document", { path: "escape/new.md", content: "x" });
  check("refuses to create through a link", !r.ok);
  check("nothing was written outside", !(await fs.readdir(outside)).includes("new.md"));
}

// writing
r = await call("create_document", { path: "ideas/new idea.md", content: "# Idea\n" });
check("creates with folders", r.ok && (await fs.readFile(path.join(dir, "ideas", "new idea.md"), "utf8")) === "# Idea\n", r);
r = await call("create_document", { path: "ideas/new idea.md", content: "again" });
check("create refuses an existing file", !r.ok && /already exists/.test(r.text));
r = await call("create_document", { path: "notes/data.csv", content: "x" });
check("only Markdown and text can be written", !r.ok && /Only Markdown/.test(r.text));

r = await call("edit_document", { path: "Plan.md", old_text: "- one", new_text: "- one\n- two", expected_version: v1 });
check("edit replaces a unique match", r.ok && (await fs.readFile(path.join(dir, "Plan.md"), "utf8")).includes("- one\n- two\n"), r);
r = await call("write_document", { path: "Plan.md", content: "stale", expected_version: v1 });
check("a stale version is refused", !r.ok && /changed since/.test(r.text), r.text);
r = await call("edit_document", { path: "Plan.md", old_text: "## ", new_text: "### " });
check("an ambiguous edit is refused", !r.ok && /appears 2 times/.test(r.text), r.text);
r = await call("edit_document", { path: "Plan.md", old_text: "## ", new_text: "### ", replace_all: true });
check("replace_all", r.ok && r.data.replacements === 2);
r = await call("edit_document", { path: "Plan.md", old_text: "nowhere", new_text: "x" });
check("a missing match is explained", !r.ok && /not found/.test(r.text));
r = await call("edit_document", { path: "notes/win.md", old_text: "line one\nline two", new_text: "first\nsecond" });
check("Windows line endings are kept", r.ok && (await fs.readFile(path.join(dir, "notes", "win.md"), "utf8")) === "first\r\nsecond\r\n", r.text);

await fs.writeFile(path.join(dir, "Plan.md"), "# Plan\n\n## Goals\n\n- one\n\n## Later\n\nText.\n");
r = await call("append_to_document", { path: "Plan.md", content: "- two", under_heading: "Goals" });
let t = await fs.readFile(path.join(dir, "Plan.md"), "utf8");
check("append under a heading", r.ok && t === "# Plan\n\n## Goals\n\n- one\n\n- two\n\n## Later\n\nText.\n", t);
r = await call("append_to_document", { path: "Plan.md", content: "The end.\n" });
t = await fs.readFile(path.join(dir, "Plan.md"), "utf8");
check("append at the end", t.endsWith("Text.\n\nThe end.\n"), t);
r = await call("append_to_document", { path: "Plan.md", content: "x", under_heading: "Nope" });
check("unknown heading lists the headings", !r.ok && /Goals/.test(r.text));
r = await call("write_document", { path: "Plan.md", content: "# New\n" });
check("write replaces", r.ok && (await fs.readFile(path.join(dir, "Plan.md"), "utf8")) === "# New\n");
check("no temporary files left", !(await fs.readdir(dir)).some((n) => n.includes(".tmp")));

r = await call("rename_document", { from: "ideas/new idea.md", to: "archive/idea.md" });
check("rename moves", r.ok && (await fs.readFile(path.join(dir, "archive", "idea.md"), "utf8")) === "# Idea\n");
r = await call("rename_document", { from: "archive/idea.md", to: "Plan.md" });
check("rename refuses a taken name", !r.ok);
r = await call("delete_document", { path: "archive/idea.md" });
const trash = r.data && r.data.trash;
check("delete moves to .trash", r.ok && (await fs.readFile(path.join(dir, ...trash.split("/")), "utf8")) === "# Idea\n", r);
r = await call("list_documents", {});
check("trash is not listed", !r.data.documents.some((d) => d.path.includes("idea.md")));

// protocol
r = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
check("initialize agrees on the version", r.result.protocolVersion === "2025-06-18" && r.result.capabilities.tools && r.result.serverInfo.name === "markdown-editor");
{
  // The server, the extension manifest and package.json carry the same release number.
  const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const pkg = JSON.parse(await fs.readFile(path.join(repo, "package.json"), "utf8"));
  const manifest = JSON.parse(await fs.readFile(path.join(repo, "mcp", "manifest.json"), "utf8"));
  check("the server reports the package version", r.result.serverInfo.version === pkg.version, r.result.serverInfo.version);
  check("the extension manifest has the package version", manifest.version === pkg.version, manifest.version);
}
r = await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
check("an unknown version gets the newest", r.result.protocolVersion === "2025-11-25");
r = await handle({ jsonrpc: "2.0", method: "notifications/initialized" });
check("notifications get no answer", r === null);
r = await handle({ jsonrpc: "2.0", id: 3, method: "tools/list" });
check("ten tools with annotations", r.result.tools.length === 10 && r.result.tools.find((x) => x.name === "read_document").annotations.readOnlyHint && r.result.tools.find((x) => x.name === "delete_document").annotations.destructiveHint, r.result.tools.map((x) => x.name));
r = await handle({ jsonrpc: "2.0", id: 4, method: "nope" });
check("unknown method", r.error.code === -32601);
r = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } });
check("unknown tool", r.error && r.error.code === -32602);

// over stdio, as a client starts it
const server = spawn(process.execPath, [fileURLToPath(new URL("../mcp/server.mjs", import.meta.url)), dir], { stdio: ["pipe", "pipe", "pipe"] });
const lines = [];
let buf = "";
server.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
const send = (m) => server.stdin.write(JSON.stringify(m) + "\n");
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_document", arguments: { path: "notes/todo.txt" } } });
server.stdin.write("not json\n");
await new Promise((res) => { const t0 = Date.now(); const tick = () => (lines.length >= 3 || Date.now() - t0 > 5000 ? res() : setTimeout(tick, 20)); tick(); });
server.stdin.end();
check("stdio: initialize", lines.find((l) => l.id === 1)?.result?.serverInfo?.name === "markdown-editor", lines);
check("stdio: a tool call", lines.find((l) => l.id === 2)?.result?.content?.[0]?.text === "buy milk\ncall Sam\n", lines);
check("stdio: bad input is a parse error, not a crash", lines.some((l) => l.error && l.error.code === -32700));
check("stdio: nothing else on stdout", lines.length === 3, lines.length);
const code = await new Promise((res) => server.on("close", res));
check("stdio: exits when the client closes", code === 0, code);

const noArg = spawn(process.execPath, [fileURLToPath(new URL("../mcp/server.mjs", import.meta.url))], { stdio: "pipe" });
check("no folder: exits with usage", (await new Promise((res) => noArg.on("close", res))) === 2);

await fs.rm(dir, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true });
console.log("mcp: " + passed + " passed" + (failed ? ", " + failed + " FAILED" : ""));
process.exit(failed ? 1 : 0);
