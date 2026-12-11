# Connect Claude to your documents

The editor comes with an MCP server (in [`mcp/`](../mcp)). With it, **Claude Desktop** and **Claude Code**
can work with the documents in a folder: list them, read them, search them, create new ones, and edit,
rename or delete existing ones. Open the same folder in the editor (**Open folder…** in the document
menu), and Claude's changes show up there within a few seconds.

Some things you could ask Claude:

- "Summarise everything in my *meetings* folder from this week."
- "Add a *Risks* section to Plan.md with the three biggest risks you can see."
- "Find every note that mentions the Lisbon trip and make a checklist from them."

## What Claude can and can't do

- **One folder only:** Claude reaches only the folder you choose. Paths that lead out of it are refused,
  including `..` and symbolic links. Hidden files such as `.env` are refused too.
- **Writing:** only Markdown (`.md`, `.markdown`, `.mdx`) and plain text (`.txt`, `.log`) can be written.
  Notebooks, tables, data and code files can be read but not changed.
- **Saves you make in the editor aren't overwritten.** Reading a document gives Claude a version token. If
  you saved the document since then, Claude's change is refused and it reads the document again.
- **Deleting:** a deleted document is moved to `.trash/` inside the folder, so you can put it back. The
  editor doesn't list `.trash`.
- **The browser library:** Claude can't reach documents in the browser library, because they live inside
  the browser. Keep the documents you want Claude to work on in a folder. To move a library document,
  open it, choose **Download as Markdown**, and save the file into the folder.

The tools are `list_documents`, `read_document`, `get_outline`, `search_documents`, `create_document`,
`write_document`, `edit_document`, `append_to_document`, `rename_document` and `delete_document`.

## Claude Desktop

1. Get the extension file, `markdown-editor.mcpb`, one of two ways:
   - In the editor, open **More → Connect Claude…** and press **Download for Claude Desktop**.
   - Or build it from the source code: `npm install && npm run mcpb`, which writes
     `dist/markdown-editor.mcpb`.
2. Double-click the file, or open Claude Desktop's **Settings → Extensions** and drag the file in.
3. Press **Install** and pick your documents folder when Claude asks.
4. Start a new chat. Claude now has the Markdown editor tools; you can turn them on or off from the
   tools menu in the chat box.

Claude Desktop runs the extension with its own built-in Node.js, so nothing else needs installing.

### Without the extension

If you'd rather edit Claude Desktop's settings file yourself, open **Settings → Developer → Edit Config**
and add the server under `mcpServers`, with the full paths to `server.mjs` and to your folder:

```json
{
  "mcpServers": {
    "markdown-editor": {
      "command": "node",
      "args": ["/Users/you/code/professional-markdown-editor/mcp/server.mjs", "/Users/you/Documents/Notes"]
    }
  }
}
```

This way needs [Node.js](https://nodejs.org/) 18 or newer installed. Restart Claude Desktop afterwards.

## Claude Code

Get the editor's source code (`git clone https://github.com/harsh040506/professional-markdown-editor`),
then run this from inside that folder, with your documents folder at the end:

```sh
claude mcp add --scope user markdown-editor -- node "$PWD/mcp/server.mjs" ~/Documents/Notes
```

On Windows (PowerShell):

```powershell
claude mcp add --scope user markdown-editor -- node "$PWD\mcp\server.mjs" "$HOME\Documents\Notes"
```

`--scope user` makes it available in every project. Leave it out to add it to the current project only.
Type `/mcp` in Claude Code to check that **markdown-editor** is connected.

The server needs no `npm install` of its own. It only uses Node.js and the editor's own source files.

## Trying the server by hand

```sh
npm run mcp -- ~/Documents/Notes
```

The server waits for MCP messages on standard input and writes nothing until a client talks to it.
`npm test` includes `test/mcp.mjs`, which runs every tool against a scratch folder and talks to the server
over stdio.
