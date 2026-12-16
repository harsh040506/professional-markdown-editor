#!/usr/bin/env node
/**
 * Markdown editor MCP server: lets Claude (Claude Desktop, Claude Code or any MCP client) list, read,
 * search, create and edit the documents in a folder, the same folder the editor opens in folder mode
 * (More… → Open folder). The editor notices changes made here within a few seconds and shows them.
 *
 * Usage:   node mcp/server.mjs <folder>        (or set MDE_FOLDER)
 * Speaks MCP over stdio (newline-delimited JSON-RPC 2.0) with no dependencies, so it runs anywhere Node
 * 18+ does. Setup for Claude Desktop and Claude Code: docs/claude.md.
 *
 * Safety: every path is checked with the editor's own rules (storage/common.js: no "..", no absolute
 * paths, no hidden files, only the types the editor opens) and must stay inside the folder after symbolic
 * links are followed. Only Markdown and plain-text files can be written. Writes go to a temporary file
 * that is then renamed, so a document is never left half-written. Deleting moves the file to .trash/ in
 * the folder, which the editor does not list, so it can be put back.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { checkDocPath, SKIP_DIRS, MAX_FILE } from "../src/client/storage/common.js";
import { isEditable, isOpenable } from "../src/shared/formats.js";

const VERSION = "3.0.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/* ---------- the folder ---------- */

// The tools Claude can call, each limited to rootDir: no path may leave the folder. Returns { root, tools }.
export function createFolderTools(rootDir) {
  const root = path.resolve(rootDir);
  let realRoot = null;
  const getRealRoot = async () => (realRoot ??= await fs.realpath(root));

  const err = (message) => Object.assign(new Error(message), { user: true });

  // A document path from Claude → an absolute path inside the folder, or an error that says why not.
  async function resolve(p, { write = false, mustExist = true } = {}) {
    let rel;
    try { rel = checkDocPath(String(p || "").replace(/^\.\//, "")); } catch (e) { throw err(e.message + " (" + JSON.stringify(p) + ")"); }
    if (write && !isEditable(rel)) throw err("Only Markdown and plain-text files can be written (" + rel + ")");
    const abs = path.join(root, ...rel.split("/"));
    const base = await getRealRoot();
    // follow symbolic links: the real file (or, for a new file, its real folder) must be inside the folder
    let real;
    try { real = await fs.realpath(abs); }
    catch (e) {
      if (e.code !== "ENOENT") throw e;
      if (mustExist) throw err("No document at " + rel);
      let dir = path.dirname(abs);
      for (;;) { try { real = path.join(await fs.realpath(dir), path.relative(dir, abs)); break; } catch (e2) { if (e2.code !== "ENOENT" || dir === root) throw e2; dir = path.dirname(dir); } }
    }
    if (real !== base && !real.startsWith(base + path.sep)) throw err("That path leads outside the folder (" + rel + ")");
    return { rel, abs };
  }

  async function walk(dir = root, prefix = "", out = [], depth = 0) {
    if (depth > 12 || out.length >= 5000) return out;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name), prefix + e.name + "/", out, depth + 1); }
      else if (e.isFile() && isOpenable(e.name)) {
        try { const st = await fs.stat(path.join(dir, e.name)); out.push({ path: prefix + e.name, size: st.size, modified: st.mtime.toISOString(), version: versionOf(st) }); } catch { /* gone */ }
      }
    }
    return out;
  }
  const versionOf = (st) => String(Math.round(st.mtimeMs)) + "-" + st.size;

  async function readText(abs, rel) {
    const st = await fs.stat(abs);
    if (!st.isFile()) throw err(rel + " is not a file");
    if (st.size > MAX_FILE) throw err(rel + " is larger than 50 MB");
    return { text: await fs.readFile(abs, "utf8"), version: versionOf(st), modified: st.mtime.toISOString() };
  }

  async function writeText(abs, text) {
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const tmp = path.join(path.dirname(abs), "." + path.basename(abs) + ".mde-" + process.pid + "-" + Date.now() + ".tmp");
    await fs.writeFile(tmp, text, "utf8");
    try { await fs.rename(tmp, abs); } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
    const st = await fs.stat(abs);
    return versionOf(st);
  }

  const checkVersion = async (abs, rel, expected) => {
    if (!expected) return;
    const now = versionOf(await fs.stat(abs));
    if (now !== expected) throw err(rel + " changed since you read it (someone may have saved it in the editor). Read it again, then retry.");
  };

  // Headings, outside fenced code, with their 1-based line numbers.
  function outlineOf(text) {
    const out = [];
    let fence = null;
    text.split(/\r?\n/).forEach((line, i) => {
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f) { if (!fence) fence = f[1][0].repeat(f[1].length); else if (line.trim().startsWith(fence)) fence = null; return; }
      if (fence) return;
      const m = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (m && m[2]) out.push({ level: m[1].length, text: m[2], line: i + 1 });
    });
    return out;
  }

  const tools = {
    list_documents: {
      description: "List the documents in the editor's folder (Markdown, text, notebooks, data and code files the editor opens), with size, last change and a version token. Optional: only those under a subfolder, or whose path contains some text.",
      input: { type: "object", properties: {
        folder: { type: "string", description: "Only list documents under this subfolder, e.g. \"projects\"" },
        contains: { type: "string", description: "Only list paths that contain this text (case-insensitive)" }
      } },
      readOnly: true,
      async run({ folder, contains } = {}) {
        let all = await walk();
        if (folder) { const f = String(folder).replace(/^\.?\/+|\/+$/g, "") + "/"; all = all.filter((d) => d.path.startsWith(f)); }
        if (contains) { const c = String(contains).toLowerCase(); all = all.filter((d) => d.path.toLowerCase().includes(c)); }
        all.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
        return { text: all.length ? all.map((d) => d.path + "  (" + d.size + " bytes, changed " + d.modified + ")").join("\n") : "No documents found.", data: { documents: all } };
      }
    },
    read_document: {
      description: "Read a document's full text. Returns a version token; pass it to write_document or edit_document so a save made in the editor in the meantime is not overwritten.",
      input: { type: "object", required: ["path"], properties: {
        path: { type: "string", description: "Path inside the folder, e.g. \"notes/todo.md\"" },
        start_line: { type: "integer", minimum: 1, description: "First line to return (optional)" },
        end_line: { type: "integer", minimum: 1, description: "Last line to return (optional)" }
      } },
      readOnly: true,
      async run({ path: p, start_line, end_line }) {
        const { rel, abs } = await resolve(p);
        const r = await readText(abs, rel);
        let text = r.text;
        if (start_line || end_line) {
          const lines = text.split(/\r?\n/);
          text = lines.slice((start_line || 1) - 1, end_line || lines.length).join("\n");
        }
        return { text, data: { path: rel, version: r.version, modified: r.modified } };
      }
    },
    get_outline: {
      description: "List a document's headings with their levels and line numbers, to find a section without reading the whole file.",
      input: { type: "object", required: ["path"], properties: { path: { type: "string" } } },
      readOnly: true,
      async run({ path: p }) {
        const { rel, abs } = await resolve(p);
        const o = outlineOf((await readText(abs, rel)).text);
        return { text: o.length ? o.map((h) => "  ".repeat(h.level - 1) + "#".repeat(h.level) + " " + h.text + "  (line " + h.line + ")").join("\n") : "No headings.", data: { path: rel, headings: o } };
      }
    },
    search_documents: {
      description: "Search the text of every Markdown and text document in the folder. Returns matching lines with their document and line number.",
      input: { type: "object", required: ["query"], properties: {
        query: { type: "string", description: "Text to find (case-insensitive), or a regular expression when regex is true" },
        regex: { type: "boolean" },
        max_results: { type: "integer", minimum: 1, maximum: 500, description: "Default 50" }
      } },
      readOnly: true,
      async run({ query, regex = false, max_results = 50 }) {
        if (!query) throw err("Enter something to search for");
        let re;
        try { re = new RegExp(regex ? query : String(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); } catch (e) { throw err("Invalid regular expression: " + e.message); }
        const hits = [];
        for (const d of await walk()) {
          if (!isEditable(d.path) || d.size > MAX_FILE) continue;
          let text;
          try { text = await fs.readFile(path.join(root, ...d.path.split("/")), "utf8"); } catch { continue; }
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length && hits.length < max_results; i++) if (re.test(lines[i])) hits.push({ path: d.path, line: i + 1, text: lines[i].slice(0, 300) });
          if (hits.length >= max_results) break;
        }
        return { text: hits.length ? hits.map((h) => h.path + ":" + h.line + ": " + h.text).join("\n") : "No matches.", data: { matches: hits } };
      }
    },
    create_document: {
      description: "Create a new Markdown (.md) or text document. Fails if one already exists at that path. Folders are created as needed.",
      input: { type: "object", required: ["path", "content"], properties: {
        path: { type: "string", description: "New path inside the folder, ending in .md (or .txt)" },
        content: { type: "string" }
      } },
      async run({ path: p, content }) {
        const { rel, abs } = await resolve(p, { write: true, mustExist: false });
        if (await exists(abs)) throw err(rel + " already exists. Use write_document or edit_document to change it.");
        const version = await writeText(abs, String(content ?? ""));
        return { text: "Created " + rel + ".", data: { path: rel, version } };
      }
    },
    write_document: {
      description: "Replace a document's whole text. Pass the version from read_document so a newer save is not overwritten. For small changes prefer edit_document.",
      input: { type: "object", required: ["path", "content"], properties: {
        path: { type: "string" }, content: { type: "string" },
        expected_version: { type: "string", description: "The version token from read_document" }
      } },
      destructive: true,
      async run({ path: p, content, expected_version }) {
        const { rel, abs } = await resolve(p, { write: true });
        await checkVersion(abs, rel, expected_version);
        const version = await writeText(abs, String(content ?? ""));
        return { text: "Saved " + rel + ".", data: { path: rel, version } };
      }
    },
    edit_document: {
      description: "Change part of a document: replaces old_text with new_text. old_text must appear exactly once (include a little surrounding text to make it unique) unless replace_all is true.",
      input: { type: "object", required: ["path", "old_text", "new_text"], properties: {
        path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" },
        replace_all: { type: "boolean" }, expected_version: { type: "string" }
      } },
      destructive: true,
      async run({ path: p, old_text, new_text, replace_all = false, expected_version }) {
        const { rel, abs } = await resolve(p, { write: true });
        await checkVersion(abs, rel, expected_version);
        const { text } = await readText(abs, rel);
        if (!old_text) throw err("old_text is empty");
        // the file may use Windows line endings; match either way and keep the file's own
        const crlf = /\r\n/.test(text);
        const norm = (s) => (crlf ? String(s).replace(/\r?\n/g, "\r\n") : String(s).replace(/\r\n/g, "\n"));
        const from = norm(old_text), to = norm(new_text);
        const count = text.split(from).length - 1;
        if (count === 0) throw err("old_text was not found in " + rel + ". Read the document again; it may have changed.");
        if (count > 1 && !replace_all) throw err("old_text appears " + count + " times in " + rel + ". Include more surrounding text, or set replace_all.");
        const version = await writeText(abs, text.split(from).join(to));
        return { text: "Edited " + rel + " (" + (replace_all ? count : 1) + " change" + (count > 1 && replace_all ? "s" : "") + ").", data: { path: rel, version, replacements: replace_all ? count : 1 } };
      }
    },
    append_to_document: {
      description: "Add text to the end of a document, or to the end of one section (under_heading: the heading's text, without the #s).",
      input: { type: "object", required: ["path", "content"], properties: {
        path: { type: "string" }, content: { type: "string" },
        under_heading: { type: "string", description: "Add at the end of this section instead of the end of the document" }
      } },
      async run({ path: p, content, under_heading }) {
        const { rel, abs } = await resolve(p, { write: true });
        const { text } = await readText(abs, rel);
        const nl = /\r\n/.test(text) ? "\r\n" : "\n";
        const add = String(content ?? "").replace(/\r?\n/g, nl).replace(new RegExp("(" + nl + ")+$"), "");
        const lines = text.split(/\r?\n/);
        let at = lines.length;
        if (under_heading) {
          const o = outlineOf(text);
          const want = String(under_heading).replace(/^#+\s*/, "").trim().toLowerCase();
          const i = o.findIndex((h) => h.text.trim().toLowerCase() === want);
          if (i < 0) throw err("No heading “" + under_heading + "” in " + rel + ". Headings: " + o.map((h) => h.text).join(", "));
          const next = o.slice(i + 1).find((h) => h.level <= o[i].level);
          at = next ? next.line - 1 : lines.length;
        }
        while (at > 0 && lines[at - 1].trim() === "") at--; // after the section's last text, not its blank lines
        const before = lines.slice(0, at), after = lines.slice(at);
        const joined = [...before, ...(before.length ? [""] : []), add, ...(after.length && after[0].trim() !== "" ? [""] : []), ...after].join(nl);
        const out = joined.endsWith(nl) || !text.endsWith(nl) ? joined : joined + nl;
        const version = await writeText(abs, out);
        return { text: "Added to " + rel + (under_heading ? " under “" + under_heading + "”" : "") + ".", data: { path: rel, version } };
      }
    },
    rename_document: {
      description: "Rename or move a document inside the folder. Fails if the new path is taken.",
      input: { type: "object", required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" } } },
      async run({ from, to }) {
        const a = await resolve(from);
        const b = await resolve(to, { mustExist: false });
        if (await exists(b.abs) && a.abs.toLowerCase() !== b.abs.toLowerCase()) throw err(b.rel + " already exists");
        await fs.mkdir(path.dirname(b.abs), { recursive: true });
        await fs.rename(a.abs, b.abs);
        return { text: "Renamed " + a.rel + " to " + b.rel + ".", data: { from: a.rel, to: b.rel } };
      }
    },
    delete_document: {
      description: "Delete a document by moving it to the folder's .trash/ folder, where it can be recovered.",
      input: { type: "object", required: ["path"], properties: { path: { type: "string" } } },
      destructive: true,
      async run({ path: p }) {
        const { rel, abs } = await resolve(p);
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const dest = path.join(root, ".trash", stamp, ...rel.split("/"));
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.rename(abs, dest);
        return { text: "Moved " + rel + " to .trash/" + stamp + "/" + rel + ".", data: { path: rel, trash: ".trash/" + stamp + "/" + rel } };
      }
    }
  };
  const exists = (abs) => fs.access(abs).then(() => true, () => false);
  return { root, tools };
}

/* ---------- MCP over stdio ---------- */

// Answers MCP requests (initialize, tools/list, tools/call …) for one folder. Returns { root, handle }.
export function createServer(folder) {
  const { root, tools } = createFolderTools(folder);
  const list = Object.entries(tools).map(([name, t]) => ({
    name, description: t.description, inputSchema: t.input,
    annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, idempotentHint: !!t.readOnly, openWorldHint: false }
  }));

  async function handle(msg) {
    const { id, method, params = {} } = msg || {};
    const reply = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
    if (!msg || msg.jsonrpc !== "2.0" || typeof method !== "string") return id === undefined ? null : fail(-32600, "Invalid request");
    if (id === undefined) return null; // notifications (initialized, cancelled …) need no answer
    switch (method) {
      case "initialize":
        return reply({
          protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "markdown-editor", title: "Markdown editor", version: VERSION },
          instructions: "These tools read and change the documents in the user's Markdown editor folder (" + path.basename(root) + "). " +
            "Use get_outline or search_documents to find things, edit_document for small changes and write_document only to replace a whole document. " +
            "Pass the version from read_document when changing a document so a save the user made in the editor is not overwritten. " +
            "The editor shows changes within a few seconds."
        });
      case "ping": return reply({});
      case "tools/list": return reply({ tools: list });
      case "tools/call": {
        const t = tools[params.name];
        if (!t) return fail(-32602, "Unknown tool: " + params.name);
        try {
          const r = await t.run(params.arguments || {});
          return reply({ content: [{ type: "text", text: r.text }], structuredContent: r.data, isError: false });
        } catch (e) {
          return reply({ content: [{ type: "text", text: e.user ? e.message : "Error: " + (e.code ? e.code + " " : "") + e.message }], isError: true });
        }
      }
      default: return fail(-32601, "Method not found: " + method);
    }
  }
  return { handle, root };
}

async function main() {
  const folder = process.argv[2] || process.env.MDE_FOLDER;
  if (!folder) { process.stderr.write("Usage: node mcp/server.mjs <folder>\n"); process.exit(2); }
  try { if (!(await fs.stat(folder)).isDirectory()) throw new Error("not a folder"); }
  catch (e) { process.stderr.write("markdown-editor: cannot use " + folder + ": " + e.message + "\n"); process.exit(2); }
  const server = createServer(folder);
  process.stderr.write("markdown-editor MCP server: " + server.root + "\n");
  const out = (m) => { if (m) process.stdout.write(JSON.stringify(m) + "\n"); };
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
    if (Array.isArray(msg)) { const rs = (await Promise.all(msg.map(server.handle))).filter(Boolean); if (rs.length) out(rs); }
    else out(await server.handle(msg));
  });
  rl.on("close", () => process.exit(0));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
