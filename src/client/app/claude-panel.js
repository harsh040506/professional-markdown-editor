/**
 * "Connect Claude" (More menu): how to let Claude Desktop or Claude Code read and edit the documents in
 * the folder the editor has open, through the MCP server in mcp/ (docs/claude.md). The editor itself
 * does nothing here; it only explains the setup and offers the extension download.
 */
import { h, svg } from "../ui/dom.js";
import { dialog, copyText } from "../ui/overlay.js";

// Opens the dialog. folderName is the open folder (null in the browser library); openFolder lets the
// dialog offer to pick one; guideUrl links to docs/claude.md.
export function openClaudeDialog({ folderName, canPickFolder, openFolder, guideUrl }) {
  const code = (text) => h("div", { class: "sync-copy-row" }, h("code", null, text),
    h("button", { class: "icon-btn", type: "button", "data-tip": "Copy", "aria-label": "Copy command", onclick: () => copyText(text) }, svg("Copy", 15)));
  const folderPart = folderName
    ? h("p", { class: "dialog-text" }, "Choose the folder “", h("strong", null, folderName), "” when Claude asks which folder to use. Changes Claude makes show up here within a few seconds.")
    : h("p", { class: "dialog-text" }, "Claude works with documents in a folder on this computer, not with the browser library. ",
        canPickFolder ? "Open a folder here first, then pick the same folder for Claude." : "Your browser can't open folders, so use the editor in Chrome or Edge to see Claude's changes as they happen.");
  dialog({
    title: "Connect Claude", width: 520,
    body: h("div", null,
      h("p", { class: "dialog-text" }, "Let Claude list, read, search, create and edit your documents. It can only reach the one folder you choose, and anything it deletes goes to a .trash folder inside it."),
      folderPart,
      h("div", { class: "sync-setup" },
        h("p", { class: "dialog-text" }, h("strong", null, "Claude Desktop: "), "download the extension, then double-click it, or drag it into Settings → Extensions."),
        h("p", { class: "dialog-text" }, h("strong", null, "Claude Code: "), "get the editor's source code, then run this in it, with your folder at the end:"),
        code("claude mcp add --scope user markdown-editor -- node \"$PWD/mcp/server.mjs\" ~/Documents/Notes"),
        h("p", { class: "dialog-text" }, h("a", { href: guideUrl, target: "_blank", rel: "noopener noreferrer" }, "Full setup guide"), "."))),
    actions: [
      ...(!folderName && canPickFolder ? [{ label: "Open folder…", run: (close) => { close(); openFolder(); } }] : []),
      { label: "Download for Claude Desktop", variant: "primary", icon: "Claude", run: () => {
        const a = h("a", { href: "markdown-editor.mcpb", download: "markdown-editor.mcpb" });
        document.body.append(a); a.click(); a.remove();
      } }
    ]
  });
}
