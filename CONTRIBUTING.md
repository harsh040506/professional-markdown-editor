# Contributing

Thanks for helping. This is a small project with one rule that shapes most decisions: **the editor runs entirely in the browser, with no server and no account.** Changes that keep that true are easy to accept; changes that need a backend are not a fit.

## Set up

You need Node 22.12 or newer (see `.nvmrc`).

```bash
git clone https://github.com/harsh040506/professional-markdown-editor
cd professional-markdown-editor
npm install
npm run dev        # http://127.0.0.1:4317, rebuilds on every change
```

## Before you open a pull request

```bash
npm test           # round-trip, names and paths, file types, sync, the MCP server, editing commands, export output (a few seconds)
npm run test:e2e   # builds the site and drives it in Chrome, Edge or Chromium
```

`test:e2e` needs a Chromium-based browser; it finds an installed one, or set `CHROME_PATH`. It checks start-up, typing shortcuts, find and replace, scrolling, the read-only lock, saving, version history, folder mode, the three exports and offline use, and fails on any console error.

If you change how Markdown is read or written, add a file that exercises it to `test/fixtures/`. `npm run test:roundtrip` requires every fixture to survive open, save, open, save without changing.

## Where things are

| Path | What it does |
|---|---|
| `src/client/app/main.js` | The app shell: toolbar, document lifecycle, drafts, saving |
| `src/client/storage/` | Where documents live: the browser library (IndexedDB) and folder mode (File System Access API) |
| `src/client/editor/` | The ProseMirror editor: schema, commands, node views, plugins |
| `src/client/markdown.js` | The save format and the round-trip guarantee |
| `src/client/sync/` | Sync across devices: the sync logic (`engine.js`, tested without a browser), the Google Drive client and sign-in, and when sync runs |
| `src/shared/` | Markdown parsing, highlighting and math, shared by the editor and the exporters. `formats.js` lists every file type the editor opens; `convert.js` turns notebooks, tables, data and code into Markdown |
| `src/export/` | PDF (print), Word and HTML export. `page.js`, `render.js` and `docx.js` are pure and run in Node tests; `browser.js` does the parts that need a browser |
| `src/styles/` | `tokens.css` (colours and fonts), `doc.css` (the document), `ui.css` (the app), `export.css` (print and exports) |
| `mcp/` | The MCP server that lets Claude work on a folder (`server.mjs`, no dependencies) and the Claude Desktop extension's manifest |
| `scripts/build.mjs` | Builds the static site into `dist/`, including the Claude Desktop extension (`scripts/pack-mcpb.mjs`) |

Every source file starts with a comment describing its role and the rules it must keep. Please keep that up when you change a file.

## Version numbers

The version is written in `package.json` (and its lockfile) and read from there by the build (the More menu shows it) and by the Claude Desktop extension. `mcp/server.mjs` and `mcp/manifest.json` repeat it, and `npm test` checks that all three match. The README badge and the top heading of [CHANGELOG.md](CHANGELOG.md) carry it too; add a line there for every change people will notice.

## Pictures

| File | Used for | How it is made |
|---|---|---|
| `docs/images/cover.jpg` | The README header | Designed by hand; no script makes it |
| `docs/images/features/*.jpg` | The README feature pictures | Screenshots of the real app on a background, designed by hand |
| `docs/images/social-preview.jpg` | The repository's link preview on GitHub (1280×640) | Designed by hand |
| `public/og-image.jpg` | The website's link preview (1200×630, Open Graph) | Designed by hand |
| `docs/images/demo.gif` | The clip at the top of the README | `npm run demo` records it from the real app (needs Chrome, Edge or Chromium) |

GitHub doesn't read the social preview from the repository, so after changing `docs/images/social-preview.jpg`, upload it again under Settings → General → Social preview. Keep pictures under 1 MB each.

## Dependencies and licences

New dependencies should be permissively licensed (MIT, BSD, ISC, Apache-2.0, or OFL for fonts). After adding or updating one, run:

```bash
npm run notices
```

and commit the regenerated `THIRD_PARTY_NOTICES.md`. CI fails if it is out of date. Please do not add fonts, icons or images unless their licence allows them to be shipped with the app, and say where they came from in the pull request.

## Licence of contributions

Professional Markdown Editor is published under the [PolyForm Noncommercial License 1.0.0](LICENSE). By opening a pull request, you agree that your contribution is published under the same licence, and that the copyright holder may also license it to others on other terms, including commercial ones. If you can't agree to that, please say so in the pull request before it is merged.

## Security headers

`public/_headers` (Cloudflare, Netlify) and `vercel.json` carry the same Content-Security-Policy and caching rules. If you change one, change the other.

## Style

- Plain modern JavaScript (ES modules), no framework and no TypeScript build step.
- Two-space indent, semicolons, double quotes. `.editorconfig` has the rest.
- Comments explain *why*, and name the rule a piece of code protects. Match the density of the surrounding code.
- User-visible text is plain and specific: say what happened and what to do.

## Reporting problems

Use the issue templates. For security problems, see [SECURITY.md](SECURITY.md) and report privately.
