# Changelog

All notable changes to this project are listed here. Versions follow [Semantic Versioning](https://semver.org).

## 3.0.0 (2026-12-16)

Version 3 changes the licence and brings the project's pages and code comments up to date. Documents, settings, sync and the Claude connection work as they did in 2.0; nothing needs migrating.

### Licence

- **Professional Markdown Editor is now under the PolyForm Noncommercial License 1.0.0.** Anyone can use it, change it, host their own copy and share it for personal and other noncommercial purposes. Selling it, offering it as a service or using it in or for a business needs written permission first. Copies of 2.0.0 and earlier were published under the MIT licence and keep it.
- The README, `package.json` (`PolyForm-Noncommercial-1.0.0`), the Claude Desktop extension's manifest and `THIRD_PARTY_NOTICES.md` name the new licence.
- The More menu has a **Licence** item beside **Third-party licences** (formerly "Open-source licenses").
- CONTRIBUTING.md explains the terms contributions are accepted under.

### Pictures and documentation

- A new README cover, feature pictures of the app as it is today, and a new link preview for the website (`public/og-image.jpg`) and for the repository (`docs/images/social-preview.jpg`).
- The README has a plain section on the licence, and CONTRIBUTING.md lists where each picture comes from and how to replace it.
- Every exported function, class and constant has a short comment saying what it is for.

### Removed

- Eight older screenshots, the old banner and the old social preview, which the README no longer uses, along with the script that took the screenshots and its sample document.
- The script that drew the old banner and cards is now `npm run demo`, which only records the README's demo clip.

## 2.0.0 (2026-12-11)

### Added

- **Rename** from the document menu, with <kbd>F2</kbd>, or with the pencil in the Open dialog, in the browser library and in folder mode. Drafts, version history and the remembered export name move with the file, and other open tabs follow it.
- **Front matter** (`---` YAML or `+++` TOML) is shown as a Properties panel and saved back exactly as written. Exports leave it out; `/properties` adds one.
- **More file types.** Plain text (`.txt`, `.log`) is edited and saved as plain text. Jupyter notebooks, CSV and TSV tables, data files (JSON, YAML, TOML, XML) and code files open as read-only pages that export like any document, and **Convert to Markdown** turns one into a new document. Web pages (`.html`) are converted to Markdown when opened, and MDX opens as Markdown.
- **Save back to the file you opened** in Chrome and Edge, with a check that no other program changed it in the meantime. The installed app can be chosen as the opener for every supported type.
- **Footnotes and reference links** are kept in the form they were written. <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> adds a footnote, and Word exports get real footnotes.
- **Callouts** (GitHub's five types and Obsidian's `> [!tip]- Title`), drawn as coloured boxes in the editor and every export.
- **Table of contents** with `[[toc]]`, kept up to date and linked in every export, and an **outline sidebar** (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>O</kbd>).
- **Focus mode** (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>J</kbd>) and **typewriter scrolling**.
- **Copy as formatted text**, for pasting into mail, Google Docs, Word and chat apps.
- **Recent files** in the document menu.
- **Changes made elsewhere are picked up** in folder mode and for files opened from the computer. With unsaved changes, you choose which version to keep.
- **Sync across devices** through a hidden app folder in your own Google Drive, straight from the browser, with no server. Off by default. See [docs/sync.md](docs/sync.md).
- **Claude connection:** an MCP server and a Claude Desktop extension that let Claude list, read, search, create and edit the documents in the folder you open. See [docs/claude.md](docs/claude.md).
- The version number is shown at the bottom of the More menu.

### Changed

- A document's name is its file name. A new, unnamed document takes its first heading until you name it; switch that off in More.
- `.txt` files are now saved as plain text, not rewritten as Markdown.
- The first-run page is a short, editable tour of the editor.
- Name rules refuse Windows device names (`con`, `nul` …), names ending in a dot or space, and parts over 255 bytes. Names are stored in Unicode NFC.
- Updated ProseMirror, Mermaid, docx and the test browser library to their latest versions. Building from source needs Node 22.12 or newer.

### Fixed

- Pressing a toolbar menu button (Fonts, Insert, Export, Theme, More, the document menu) while its menu was open stacked a second copy of the menu on top, and choosing an item left the copies behind. The button now closes its menu, and only one menu is ever open per button. The same goes for a code block's language list.
- Keyboard shortcuts such as <kbd>Ctrl</kbd>+<kbd>S</kbd> and <kbd>Ctrl</kbd>+<kbd>O</kbd> pressed inside a dialog no longer open a second dialog behind it.
- Menus and pop-ups now follow the page when it scrolls, instead of staying where they were opened.
- The "changed outside the editor" message no longer stays on screen after you save, reload or open another document, and a newer one replaces it instead of piling up.
- The same message shown twice in a row replaces the first instead of stacking, and pressing Sync now repeatedly shows one "Syncing…" message.
- Menus that are taller or wider than the window, such as More on a phone, now scroll instead of running off the screen.
- The Copy buttons in the sync and Claude panels say when the browser refuses to copy, instead of failing silently.
- A message that changes from "working" to done now shows its tick or warning icon.
- Toolbar buttons that open a menu tell screen readers so, and whether the menu is open.
- "Find and replace" in the menus now shows the shortcut that opens it (<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>F</kbd>), not the one for Find.

## 1.0.0 (2026-11-14)

First public version.

- WYSIWYG Markdown editing with a slash menu and a formatting bar, saved as plain Markdown that reads back exactly as written.
- LaTeX math (KaTeX), syntax-coloured code in 34 languages, tables, Mermaid diagrams, checklists and collapsible sections. Math pasted from web pages and chat apps stays math.
- Export to PDF (through the browser's print dialog), Word with native equations, self-contained HTML, and Markdown.
- Find and replace, version history, a read-only lock, drafts that survive a closed tab, light and dark themes.
- A browser library, or folder mode for a real folder on your computer (Chromium browsers).
- Works offline and installs as an app. No server, no account, no tracking.
