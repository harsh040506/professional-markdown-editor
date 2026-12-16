// Builds the Claude Desktop extension: dist/markdown-editor.mcpb, a zip holding manifest.json, an icon
// and the MCP server (mcp/server.mjs) bundled into one file with the editor code it shares. The site
// build calls this, so the extension can be downloaded from the editor itself; `npm run mcpb` makes it alone.
// See docs/claude.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import JSZip from "jszip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Writes the Claude Desktop extension (a zip with the MCP server bundled into one file and its manifest).
export async function packMcpb(outFile = path.join(root, "dist", "markdown-editor.mcpb")) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "mcp", "manifest.json"), "utf8"));
  manifest.version = pkg.version;
  const bundle = await esbuild.build({
    entryPoints: [path.join(root, "mcp", "server.mjs")], bundle: true, platform: "node", format: "esm",
    target: "node18", write: false, legalComments: "inline", logLevel: "warning",
    banner: { js: "// Markdown editor MCP server " + pkg.version + " (PolyForm Noncommercial 1.0.0). Source: https://github.com/harsh040506/professional-markdown-editor/tree/main/mcp" }
  });
  const zip = new JSZip();
  // a fixed date keeps the file identical from build to build when nothing changed
  const date = new Date("2025-01-01T00:00:00Z");
  zip.file("manifest.json", JSON.stringify(manifest, null, 2) + "\n", { date });
  zip.file("server/index.mjs", bundle.outputFiles[0].contents, { date });
  zip.file("icon.png", fs.readFileSync(path.join(root, "public", "icon-512.png")), { date });
  zip.file("LICENSE", fs.readFileSync(path.join(root, "LICENSE")), { date });
  const data = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 }, platform: "UNIX" });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, data);
  return { file: outFile, bytes: data.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const r = await packMcpb(out);
  console.log("wrote " + path.relative(process.cwd(), r.file) + " (" + Math.round(r.bytes / 1024) + " KB)");
}
