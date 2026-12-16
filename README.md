<div align="center">

<img src="docs/images/cover.jpg" alt="Professional Markdown Editor: write Markdown the way it will look" width="100%">

<br>

[![Version 3.0.0](https://img.shields.io/badge/version-3.0.0-2a78d6.svg)](CHANGELOG.md)
[![Licence: PolyForm Noncommercial](https://img.shields.io/badge/licence-PolyForm%20Noncommercial-2a78d6.svg)](LICENSE)
[![CI](https://github.com/harsh040506/professional-markdown-editor/actions/workflows/ci.yml/badge.svg)](https://github.com/harsh040506/professional-markdown-editor/actions/workflows/ci.yml)
![Runs in your Browser](https://img.shields.io/badge/runs%20in-your%20browser-1e754f.svg)
![No Server](https://img.shields.io/badge/server-none-1e754f.svg)
![Works Offline](https://img.shields.io/badge/works-offline-1e754f.svg)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-b56959.svg)](CONTRIBUTING.md)

**A WYSIWYG Markdown editor that lives in a browser tab.**<br>
Math, diagrams and tables as you type. Export to PDF, Word (with real equations) and HTML.<br>
No account. No server. No tracking. Your files stay on your devices, with optional sync through your own Google Drive.

[**Try it**](https://professional-markdown-editor.vercel.app) · [What's new in 3.0](CHANGELOG.md#300-2026-12-16) · [Deploy your own](#deploy-your-own-free) · [Features](#what-you-get) · [Contribute](CONTRIBUTING.md)

<br>

<img src="docs/images/demo.gif" alt="Typing Markdown in the editor: headings, bold, a checklist, an equation and a diagram appear as formatted content while you type" width="760">

</div>

<br>

## Why this exists

Most Markdown tools make you pick: a split screen full of asterisks, or a polished app that is paid, closed or tied to an account. This editor aims at the gap:

|  | Professional Markdown Editor | Typora | MarkText | StackEdit |
|---|:---:|:---:|:---:|:---:|
| Edit the formatted page directly (WYSIWYG) | ✅ | ✅ | ✅ | split view |
| Source code you can read and change | ✅ ([licence](#licence)) | ❌ | ✅ | ✅ |
| Free | ✅ for personal use | paid | ✅ | ✅ |
| Nothing to install (runs in the browser) | ✅ | ❌ | ❌ | ✅ |
| Works offline, installable | ✅ | ✅ | ✅ | partly |
| Your files stay on your computer | ✅ (sync optional) | ✅ | ✅ | optional sync |

<sub>Based on each project's public description at the time of writing; tools change, so check before you decide.</sub>

It is built for people who write things that have to leave the editor looking right: lecture notes with equations, reports with diagrams, documentation, anything that ends up as a PDF or a Word file. It also opens the files that sit beside your notes: plain text, Jupyter notebooks, CSV tables, data and code.

## What you get

<table>
<tr>
<td width="50%" valign="top">

### Write on the page
There is no separate Markdown view. Type `#`, `-`, `[ ]`, `>` or three backticks and the block appears; select text for a formatting bar; press `/` for every block. Underneath it is plain `.md` that reads back **exactly** as you wrote it (a test enforces the round trip). The lock button in the toolbar turns the page into a read-only view, so you can read, search and copy without changing anything by accident.

</td>
<td width="50%" valign="top">

<img src="docs/images/features/slash-menu.jpg" alt="The slash menu open on an empty line, listing headings, lists, quotes, code blocks and more">

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/images/features/equations.jpg" alt="An equation being edited: its LaTeX in a small box with the rendered result under it, above a table and a diagram">

</td>
<td width="50%" valign="top">

### Math, code, tables, diagrams
LaTeX equations rendered by KaTeX, with a live preview when you click one. Math pasted from web pages and chat apps stays math, whether it arrives rendered (KaTeX, MathML, Wikipedia) or as `$…$` text. Syntax-coloured code in 34 languages, with automatic detection. Tables with alignment. [Mermaid](https://mermaid.js.org) diagrams you can double-click to edit. Collapsible sections, checklists, highlights, sub- and superscripts. Footnotes, GitHub-style callouts (`> [!NOTE]`, `> [!WARNING]` …) and a `[[toc]]` table of contents that keeps itself up to date.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Export that looks like the editor
**PDF** through your browser's print dialog (selectable text, links, fonts, page numbers). **Word** with real headings, native editable equations, tables and images. **HTML** as one self-contained file that follows light and dark mode. **Markdown** as is. Footnotes become real Word footnotes, callouts keep their colours, and the table of contents links to each heading.

Collapsible sections can export open, or as summaries only, which is handy for answer keys.

</td>
<td width="50%" valign="top">

<img src="docs/images/features/export.jpg" alt="The Export menu offering PDF, Word, Markdown and HTML">

</td>
</tr>
</table>

<details>
<summary><b>Everything else</b></summary>

<br>

- **Find and replace** with match case, whole words and regular expressions (including `$1` groups). Every match is highlighted; Replace All is one Undo step.
- **Version history.** Every save keeps the text it replaced (last 50 per document). Restore one into the editor as an ordinary change, so Undo still works.
- **Rename** from the document menu, with <kbd>F2</kbd>, or with the pencil in the Open dialog. Drafts and version history move with the file. The file name is the document's name; a new, unnamed document takes its first heading until you name it (switch that off in More).
- **Front matter** (`---` YAML or `+++` TOML at the top, as used by Jekyll, Hugo, Obsidian and others) is shown as a small Properties panel and saved back exactly as written. Exports leave it out. Add one with `/properties`.
- **More than Markdown.** Plain text (`.txt`, `.log`) is edited and saved as plain text. Jupyter notebooks (`.ipynb`), tables (`.csv`, `.tsv`), data files (JSON, YAML, TOML, XML) and code files open as a read-only page you can read, search and export; **Convert to Markdown** in the document menu turns one into a new document. Notebooks can hide code or outputs. Web pages (`.html`) are converted to Markdown when opened. MDX opens as Markdown.
- **Save back to the file you opened.** In Chrome and Edge, a file opened with **Open file from computer…** (or by double-clicking it in the installed app) is saved back to that same file, with a check that no other program changed it meanwhile.
- **Footnotes and reference links kept as written.** `[^1]` footnotes, `[text][label]` links and their `[label]: url` lines stay in the form you wrote them; nothing is rewritten into inline links on save. Add a footnote with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd>.
- **Callouts.** `> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION` (GitHub) and Obsidian's `> [!tip]- Title` are drawn as coloured boxes. Type `[!TIP]` at the start of a quote, or pick one from Insert.
- **Outline and table of contents.** A sidebar lists the headings and marks the section you are in (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>O</kbd>). A `[[toc]]` line becomes a clickable table of contents in the editor and every export.
- **Focus and typewriter modes** in More: dim everything but the paragraph you are writing (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>J</kbd>), and keep the line you are typing in the middle of the window.
- **Copy as formatted text** from the document menu or the right-click menu: pastes with headings, lists, tables, links and equations into mail, Google Docs, Word and chat apps (Markdown goes along as the plain-text version).
- **Recent files** at the bottom of the document menu.
- **Changes made elsewhere are picked up.** In folder mode, and for a file opened from the computer, a file changed by another program, a sync client or git is reloaded when you have no unsaved changes (Undo brings your previous text back), and you are asked which version to keep when you do.
- **Two places to keep files.** A **browser library** that works everywhere, or **folder mode** to edit a real folder on your computer (Chrome, Edge and other Chromium browsers).
- **Images** are stored beside the document in `assets/`, so the Markdown stays small and portable. Paste or drop them in.
- **Works offline** and installs as an app. Installed copies can be chosen as the opener for every type above, and a file opened while the app is running goes to the open window.
- **Drafts are never lost.** Every change is kept in the browser a moment after you stop typing (and at once when the tab is hidden or closed), and offered back when you open the file again. If the browser refuses to keep a draft, you are told.
- **Light, dark and system themes**, three font roles (serif, sans, mono), a wide-page toggle, spell check, word count and reading time.
- **Phone friendly.** The toolbar adapts; everything is reachable from the Insert and More menus.
- **Safe with documents from anyone.** Raw HTML in Markdown is shown as text, never run. Dangerous link types are refused. A strict Content-Security-Policy is shipped. See [SECURITY.md](SECURITY.md).

</details>

<p align="center">
  <img src="docs/images/features/hero.jpg" alt="The editor open on its welcome page, with a table of contents and formatted text" width="100%">
</p>
<p align="center">
  <img src="docs/images/features/diagrams.jpg" alt="A Mermaid flowchart drawn inside the document" width="49%">
  <img src="docs/images/features/focus-outline.jpg" alt="Focus mode dims every paragraph but the one being written, with the outline sidebar on the left" width="49%">
</p>
<p align="center">
  <img src="docs/images/features/code-languages.jpg" alt="A code block with its language list open" width="31%">
  <img src="docs/images/features/callouts.jpg" alt="A note callout, a section that folds, a list and a footnote in one document" width="35.5%">
  <img src="docs/images/features/more-menu.jpg" alt="The More menu: find and replace, theme, spell check, focus mode, sync and Claude" width="31%">
</p>

## Try it in 10 seconds

Open the [live editor](https://professional-markdown-editor.vercel.app) and start typing, or drag a `.md` file onto the page. Press <kbd>Ctrl</kbd>+<kbd>S</kbd> (<kbd>⌘</kbd>+<kbd>S</kbd>) to save into your browser library. In Chrome or Edge, **Document menu → Open folder…** edits the files in a folder you choose.

## Deploy your own, free

It is a folder of static files, so any static host works. Your own copy is covered by the same [licence](#licence) as this one: free for personal and other noncommercial use. No database and no functions. The one optional environment variable, `MDE_GOOGLE_CLIENT_ID`, turns on sync across devices for everyone who uses your copy ([docs/sync.md](docs/sync.md)).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fharsh040506%2Fprofessional-markdown-editor)

| Host | Settings | Free-tier notes |
|---|---|---|
| **Vercel** | Settings come from `vercel.json` | The free Hobby plan is for non-commercial use, per Vercel's terms. |
| **Cloudflare Pages** | Build command `npm run build`, output directory `dist` | Free plan: 500 builds a month, 20,000 files, 25 MiB per file. This site is about 160 files, the largest 1.5 MB. |
| **Anything else** | `npm run build`, then upload `dist/` | Netlify, S3 and CloudFront, nginx, a Raspberry Pi. |

Security headers and caching ship in `public/_headers` (Cloudflare, Netlify) and `vercel.json`. Set `SITE_URL=https://your.domain` when building to get absolute links in social-card previews. More in [docs/deploy.md](docs/deploy.md).

## Run it locally

```bash
git clone https://github.com/harsh040506/professional-markdown-editor
cd professional-markdown-editor
npm install
npm run dev          # http://127.0.0.1:4317, rebuilds when you save a file
```

```bash
npm run build        # the site, in dist/
npm run preview      # serve dist/ the way a static host would
npm test             # unit tests: round-trip, file types, sync, the Claude connection, export output
npm run test:e2e     # drives the built site in Chrome, Edge or Chromium
```

Needs Node 22.12 or newer. There is no backend to start.

## Where your documents live

| | Browser library (default) | Folder mode |
|---|---|---|
| Works in | Every modern browser | Chrome, Edge, Opera and other Chromium browsers |
| Stored in | This browser's IndexedDB | A folder on your computer, as plain `.md` and `.txt` files (other types it opens are listed too) |
| Setup | None | Pick a folder once; the browser asks permission |
| Changes made by other programs | n/a | Picked up while you edit; with unsaved changes you choose which version to keep |
| Sync across devices | Optional, through a hidden app folder in your Google Drive ([setup](docs/sync.md)) | Use any sync app on the folder itself |
| Survives clearing site data | No (the app asks the browser to keep it, but export what matters) | Yes |
| Version history | ✅ | ✅ (kept in the browser, not in your folder) |

A browser library is convenient, but it is not a backup. Use folder mode, sync, or **Download as Markdown**, for anything you cannot lose.

**Claude can work on your documents too.** The editor comes with an MCP server and a Claude Desktop extension (More → Connect Claude). They let Claude list, read, search, create and edit the documents in the folder you open here, and the editor shows each change within a few seconds. Setup for Claude Desktop and Claude Code is in [docs/claude.md](docs/claude.md).

**Sync across devices** (More → Sync across devices) keeps the library the same on your phone and computers when you sign in with the same Google account. Files go to Drive's hidden app folder, which only this editor can open, straight from the browser. It needs a free Google client ID once; [docs/sync.md](docs/sync.md) walks through it.

## How exporting works

| Format | How it is made | Notes |
|---|---|---|
| **PDF** | The page is laid out with CSS print rules and handed to the browser's print dialog; choose *Save as PDF* | A4, Letter or Legal, three margin sizes, page numbers, optional title header. Chrome, Edge and Safari draw page numbers; Firefox does not support the CSS for that yet |
| **Word (.docx)** | Built in the browser with the [`docx`](https://docx.js.org) library | Real heading styles, native numbered and bulleted lists, **native Word equations**, tables with repeating header rows, syntax-coloured code, images, diagrams as PNG, internal links |
| **HTML** | One file, with fonts, math fonts, images and diagrams inside | Light and dark diagrams; collapsible sections stay clickable |
| **Markdown** | The editor's own serializer | Exactly what Save writes |

## How it is built

```mermaid
flowchart LR
  subgraph Browser
    UI[App shell<br/>toolbar · dialogs · drafts] --> ED[ProseMirror editor<br/>schema · commands · node views]
    ED <--> MD[Markdown parser and serializer<br/>markdown-it · round-trip tested]
    UI --> ST{Storage}
    ST --> LIB[(Library<br/>IndexedDB)]
    ST --> FLD[(Folder<br/>File System Access API)]
    UI -. optional .-> SY[Sync<br/>Google Drive app folder]
    UI --> EX[Exporters]
    EX --> PDF[PDF<br/>print dialog]
    EX --> DOC[Word<br/>docx · OMML equations]
    EX --> HTM[HTML<br/>self-contained]
  end
  CDN[Static host<br/>Vercel · Cloudflare · any] -. serves files once .-> Browser
  MCP[MCP server<br/>Claude Desktop · Claude Code] <--> DISK[(The same folder<br/>on your computer)]
  FLD -. same files .- DISK
```

The host only ever serves files. After the page has loaded there is no network traffic about your documents, unless you turn on sync, and with the service worker the editor opens with no network at all. The MCP server runs on your own computer, started by Claude, and only reaches the folder you give it.

- [ProseMirror](https://prosemirror.net) for the editor, [markdown-it](https://github.com/markdown-it/markdown-it) for parsing, [KaTeX](https://katex.org) for math, [Mermaid](https://mermaid.js.org) for diagrams, [highlight.js](https://highlightjs.org) for code, [docx](https://docx.js.org) for Word.
- Plain JavaScript modules bundled by [esbuild](https://esbuild.github.io); no framework, no TypeScript build. The whole build takes about two seconds.
- Every source file opens with a comment on its role and the rules it must keep. Start with `src/client/app/main.js` (the document lifecycle), `src/client/markdown.js` (the save format), `src/export/` (the exporters), `src/client/sync/` (sync) and `mcp/server.mjs` (the Claude connection).

## Keyboard shortcuts

| | Windows / Linux | Mac |
|---|---|---|
| Save · Open | <kbd>Ctrl</kbd>+<kbd>S</kbd> · <kbd>Ctrl</kbd>+<kbd>O</kbd> | <kbd>⌘</kbd>+<kbd>S</kbd> · <kbd>⌘</kbd>+<kbd>O</kbd> |
| Rename | <kbd>F2</kbd> | <kbd>F2</kbd> |
| Insert any block | <kbd>/</kbd> on an empty line | same |
| Find · Replace | <kbd>Ctrl</kbd>+<kbd>F</kbd> · <kbd>Ctrl</kbd>+<kbd>H</kbd> | <kbd>⌘</kbd>+<kbd>F</kbd> · <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>F</kbd> |
| Move block up · down | <kbd>Alt</kbd>+<kbd>↑</kbd> · <kbd>↓</kbd> | <kbd>⌥</kbd>+<kbd>↑</kbd> · <kbd>↓</kbd> |
| Bold · Italic · Link | <kbd>Ctrl</kbd>+<kbd>B</kbd> · <kbd>I</kbd> · <kbd>K</kbd> | <kbd>⌘</kbd>+<kbd>B</kbd> · <kbd>I</kbd> · <kbd>K</kbd> |
| Export PDF | <kbd>Ctrl</kbd>+<kbd>P</kbd> | <kbd>⌘</kbd>+<kbd>P</kbd> |
| Footnote | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>N</kbd> |
| Outline sidebar · Focus mode | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>O</kbd> · <kbd>J</kbd> | <kbd>⌘</kbd>+<kbd>⌥</kbd>+<kbd>O</kbd> · <kbd>J</kbd> |
| Lock · unlock (view only) | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> | <kbd>⌘</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> |
| Every shortcut | <kbd>Ctrl</kbd>+<kbd>/</kbd> | <kbd>⌘</kbd>+<kbd>/</kbd> |

## Browser support

| | Chrome, Edge, Opera | Safari | Firefox |
|---|:---:|:---:|:---:|
| Editing, library, version history | ✅ | ✅ | ✅ |
| Math, diagrams, Word and HTML export | ✅ | ✅ | ✅ |
| PDF export | ✅ | ✅ | ✅ |
| Page numbers in the PDF | ✅ | ✅ (18.2+) | ❌ |
| Folder mode | ✅ | ❌ | ❌ |
| Offline and install | ✅ | ✅ | offline only |

<sub>The automated tests run in Chrome-family browsers. Firefox and Safari columns reflect what those browsers support and are not yet covered by tests; please open an issue if something misbehaves there.</sub>

## Privacy

The app has no analytics, no cookies, no accounts and no calls home. Fonts, math fonts and every script are served from the same site. The only requests beyond that are the ones a document asks for, such as an image linked from the web, and, if you turn on sync, requests to Google Drive for your own app folder. Details and the threat model are in [SECURITY.md](SECURITY.md).

## Roadmap

Ideas that fit the "no server" rule, roughly in order. Open an issue to nudge one up. What has shipped is in the [changelog](CHANGELOG.md).

- [ ] Import from `.docx`
- [ ] Optional sync through a Git repository you choose
- [ ] Several documents open side by side in tabs

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers set-up, tests and where things live. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

If the editor saves you time, a star helps other people find it.

[![Star History Chart](https://api.star-history.com/svg?repos=harsh040506/professional-markdown-editor&type=Date)](https://star-history.com/#harsh040506/professional-markdown-editor&Date)

## Licence

Professional Markdown Editor is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE).

- **You can** use it, study the code, change it for yourself, host your own copy and share it with others, for any noncommercial purpose: personal use, hobby projects, study and research. Schools, charities and public bodies can use it too.
- **You can't** sell it, offer it as a paid product or service, or use it in or for a business, without written permission first.
- **For anything else,** including commercial use, open an issue or get in touch through [@harsh040506](https://github.com/harsh040506) on GitHub before you start.

Versions 2.0.0 and earlier were published under the MIT licence, and copies of those keep it.

The app bundles open-source packages under their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): fonts under the SIL Open Font License (DM Sans, Newsreader, JetBrains Mono), icons from [Hugeicons](https://hugeicons.com) (free set, MIT), and `mathml2omml` (LGPL-3.0, loaded only when exporting to Word and replaceable). Both licences are also linked from the app's More menu.

## Author

Built by **Harsh Chhajer**: [GitHub](https://github.com/harsh040506) · [LinkedIn](https://in.linkedin.com/in/harshchhajer) · [X](https://x.com/HarshChhajer456)
