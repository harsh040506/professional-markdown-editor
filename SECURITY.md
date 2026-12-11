# Security

## Reporting a vulnerability

Please report vulnerabilities **privately** through [GitHub's private vulnerability reporting](https://github.com/harsh040506/professional-markdown-editor/security/advisories/new) rather than a public issue. I will acknowledge a report within a few days and keep you updated until it is fixed.

## What the app does and does not do

The editor is a static web page. There is no server component, no account, no analytics and no network call that carries your documents, unless you turn on sync (below).

- Documents are kept in your browser (IndexedDB) or, in folder mode, in a folder you pick with the browser's own picker. Nothing is uploaded.
- Exports (PDF, Word, HTML) are built in your browser.
- The only requests the app makes beyond loading itself are the ones a document asks for: images and links that point to the web.
- Sync across devices is off by default. When you turn it on, the browser library is copied to and from the hidden app folder (`drive.appdata` scope) of the Google account you sign in with, directly from the browser. The access token lasts about an hour, is kept in this browser's localStorage until then, and can only reach that folder. Sign-in runs in Google's own window and returns to `oauth.html`, which hands the token to the app over a same-site BroadcastChannel and removes it from the address bar. No Google script is loaded, so the Content-Security-Policy is unchanged. See [docs/sync.md](docs/sync.md).
- The Claude connection (`mcp/server.mjs`) is a separate program that runs on your own computer only when you add it to Claude Desktop or Claude Code. It has no network code. It reads and writes only inside the folder you give it, and only the file types the editor opens. See [docs/claude.md](docs/claude.md).

## What protects you

- **Content-Security-Policy** (`public/_headers`, `vercel.json`): scripts may only come from the app's own files; no inline scripts, no `eval`, no plugins, no framing.
- **Documents cannot inject markup.** Raw HTML in Markdown is shown as text, never run. KaTeX runs with `trust: false`. Mermaid runs with `securityLevel: "strict"`.
- **Links are filtered.** Only web, email, phone, `#anchor` and relative links open from the editor; `javascript:`, `data:` and similar targets are refused (`isSafeHref`, tested in `test/paths.mjs`).
- **Storage paths are checked.** Names with `..`, absolute paths, hidden parts (`.git`, `.env`) and unsafe characters are refused before any read or write, in the library, folder mode and the MCP server (`src/client/storage/common.js`, tested in `test/naming.mjs`, `test/mcp.mjs` and `test/e2e.mjs`). Windows device names such as `con` and `nul` are refused too.
- **Folder mode is limited by the browser.** The app can only touch the folder you chose, only after you allow it.
- **The MCP server stays in its folder.** It resolves symbolic links before allowing a path, writes through a temporary file that is then renamed, refuses a write when the file was saved in the editor since Claude read it, and moves deleted documents to `.trash/` inside the folder instead of deleting them.

## Things to be aware of

- A document can link to an image on any HTTPS site. Opening such a document makes your browser request that image, which tells that site your IP address. Remote images are not fetched into the library.
- Browser storage is not a backup. Browsers can clear site data when disk space is low, or if you clear it yourself. Use folder mode, or Export → Markdown, for anything you cannot lose.
- Anyone with access to your browser profile can read the library.

## Supported versions

Only the latest version, which is the `main` branch and the live site, is maintained. The version number is at the bottom of the More menu and in [CHANGELOG.md](CHANGELOG.md).
