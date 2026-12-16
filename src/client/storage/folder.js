/**
 * Folder mode: edit a real folder of Markdown files on this computer, through the browser's File System
 * Access API (Chrome, Edge, Opera and other Chromium browsers; Firefox and Safari do not offer it).
 * The folder is chosen by the user in the browser's own picker, and the browser asks for permission; the
 * app can touch nothing outside that folder. Nothing is uploaded.
 *
 * Interface: see storage/common.js. Differences from the library:
 *   - mtime is the file's lastModified, so changes made by other programs are detected on save (409)
 *   - versions are still kept in the browser's database (the folder stays free of extra files), keyed by
 *     the folder's id, so each folder has its own history
 *   - images are written to assets/ next to the document, as ordinary files
 * Hidden entries (names starting with ".") and dependency/build folders are never listed, read or written.
 *
 * The constructor takes any FileSystemDirectoryHandle, including the origin-private one from
 * navigator.storage.getDirectory(), which is how the tests exercise this class in a headless browser.
 */
import { run } from "./idb.js";
import { snapshot, listVersions, readVersion, dropVersions, moveVersions } from "./versions.js";
import { checkDocPath, dirOf, baseOf, assetName, fail, friendly, samePathIgnoringCase, isOpenable, SKIP_DIRS, MAX_FILE, MAX_ASSET } from "./common.js";

const SCOPE = (id, path) => id + ":" + path;

// Documents in a folder on this computer, through the File System Access API. Same interface as
// LibraryBackend, so the app does not need to know which one is active.
export class FolderBackend {
  kind = "folder";
  constructor(handle, id) {
    this.handle = handle;
    this.id = id;
    this.rootName = handle.name || "Folder";
    // The text of each file as this tab last read or wrote it. A change by another program is noticed by
    // its modification time, but times can be coarse (or equal, for two writes in the same instant), so
    // the content is compared too before a save overwrites the file.
    this.known = new Map();
  }

  // Makes sure the browser lets us write to the folder. After a reload the permission has to be granted
  // again, and asking requires a click, so this can fail with 403 when called without one.
  async ensurePermission() {
    if (!this.handle.queryPermission) return true;
    const opts = { mode: "readwrite" };
    if ((await this.handle.queryPermission(opts)) === "granted") return true;
    if ((await this.handle.requestPermission(opts)) === "granted") return true;
    throw fail(403, "Permission to use the folder was not given");
  }

  // The directory handle for a "/"-separated folder path below the root ("" is the root itself).
  async dir(path, create = false) {
    let d = this.handle;
    for (const part of path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
    return d;
  }
  async fileHandle(path, create = false) {
    const d = await this.dir(dirOf(path), create);
    return d.getFileHandle(baseOf(path), { create });
  }

  async list() {
    await this.ensurePermission();
    const out = [];
    const visit = async (dir, prefix, depth) => {
      if (depth > 8 || out.length > 5000) return;
      for await (const [name, h] of dir.entries()) {
        if (name.startsWith(".")) continue;
        if (h.kind === "directory") { if (!SKIP_DIRS.has(name)) await visit(h, prefix + name + "/", depth + 1); }
        else if (isOpenable(name)) {
          try { const f = await h.getFile(); out.push({ path: prefix + name, size: f.size, mtime: f.lastModified }); } catch { /* removed while listing */ }
        }
      }
    };
    await visit(this.handle, "", 0);
    return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  }

  async read(path) {
    const p = checkDocPath(path);
    await this.ensurePermission();
    try {
      const f = await (await this.fileHandle(p)).getFile();
      if (f.size > MAX_FILE) throw fail(413, "The file is too large to open (over 50 MB)");
      const content = await f.text();
      this.known.set(p, content);
      return { path: p, content, mtime: f.lastModified };
    } catch (e) { throw friendly(e); }
  }

  // The file's date, without reading it or asking for access: null when it can't be read now.
  async stat(path) {
    try {
      if (this.handle.queryPermission && (await this.handle.queryPermission({ mode: "read" })) !== "granted") return null;
      return (await (await this.fileHandle(checkDocPath(path))).getFile()).lastModified;
    } catch { return null; }
  }

  async write(path, content, baseMtime, force = false) {
    const p = checkDocPath(path);
    if (typeof content !== "string") throw fail(400, "Missing content");
    await this.ensurePermission();
    try {
      let previous = null;
      try {
        const f = await (await this.fileHandle(p)).getFile();
        if (!force) {
          if (baseMtime == null) throw fail(409, "A file with that name already exists");
          if (Math.abs(f.lastModified - baseMtime) > 1) throw fail(409, "The file changed on disk");
        }
        previous = await f.text();
        if (!force && this.known.has(p) && this.known.get(p) !== previous) throw fail(409, "The file changed on disk");
      } catch (e) { if (e.status) throw e; /* a new file */ }
      if (previous != null && previous !== content) {
        // a failure to keep the version must not block the save
        await run(["versions"], "readwrite", (v) => snapshot(v, SCOPE(this.id, p), previous)).catch(() => {});
      }
      const w = await (await this.fileHandle(p, true)).createWritable();
      await w.write(content);
      await w.close(); // the file is replaced only now, so a crash never leaves half a document
      this.known.set(p, content);
      const f = await (await this.fileHandle(p)).getFile();
      return { path: p, mtime: f.lastModified };
    } catch (e) { throw friendly(e); }
  }

  async remove(path) {
    await this.ensurePermission();
    const d = await this.dir(dirOf(path));
    await d.removeEntry(baseOf(path));
    this.known.delete(path);
    await run(["versions"], "readwrite", (v) => dropVersions(v, SCOPE(this.id, path)));
  }

  /**
   * Renames (or moves) a file inside the folder. Uses FileSystemFileHandle.move() where the browser has
   * it (Chromium, for files on disk), which keeps the file's identity; otherwise writes the new file and
   * then removes the old one, so a failure half way never loses the text. A change of case only
   * ("notes.md" -> "Notes.md") is allowed, and goes through a temporary name on systems that would see
   * both names as the same file. Versions follow the file.
   * @returns {Promise<{path: string, mtime: number}>}
   */
  async rename(from, to) {
    const a = checkDocPath(from), b = checkDocPath(to);
    await this.ensurePermission();
    if (a === b) { const f = await (await this.fileHandle(a)).getFile(); return { path: a, mtime: f.lastModified }; }
    const caseOnly = samePathIgnoringCase(a, b);
    try {
      const src = await this.fileHandle(a).catch(() => { throw fail(404, "File not found"); });
      if (!caseOnly) {
        let exists = false;
        try { await this.fileHandle(b); exists = true; } catch { /* free */ }
        if (exists) throw fail(409, "A file with that name already exists");
      }
      const moveTo = async (handle, path) => {
        const dir = await this.dir(dirOf(path), true);
        if (dirOf(path) === dirOf(a) || caseOnly) await handle.move(baseOf(path)); else await handle.move(dir, baseOf(path));
      };
      let moved = false;
      if (typeof src.move === "function") {
        try {
          if (caseOnly) { const tmp = a + ".renaming-" + Date.now().toString(36) + ".md"; await moveTo(src, tmp); await moveTo(src, b); }
          else await moveTo(src, b);
          moved = true;
        } catch (e) { if (e && e.status) throw e; /* not supported for this file: copy instead */ }
      }
      if (!moved) {
        const content = await (await src.getFile()).text();
        const writeTo = async (path) => { const w = await (await this.fileHandle(path, true)).createWritable(); await w.write(content); await w.close(); };
        const removeAt = async (path) => (await this.dir(dirOf(path))).removeEntry(baseOf(path));
        if (caseOnly) {
          // keep a copy under a temporary name until the new name exists, so the text is never only in memory
          const tmp = a + ".renaming-" + Date.now().toString(36) + ".md";
          await writeTo(tmp); await removeAt(a); await writeTo(b); await removeAt(tmp);
        } else { await writeTo(b); await removeAt(a); }
      }
      const known = this.known.get(a);
      this.known.delete(a);
      if (known != null) this.known.set(b, known);
      await run(["versions"], "readwrite", (v) => moveVersions(v, SCOPE(this.id, a), SCOPE(this.id, b))).catch(() => {});
      const f = await (await this.fileHandle(b)).getFile();
      return { path: b, mtime: f.lastModified };
    } catch (e) { throw friendly(e); }
  }

  history(path) { return run(["versions"], "readonly", (v) => listVersions(v, SCOPE(this.id, path))); }
  version(path, id) { return run(["versions"], "readonly", (v) => readVersion(v, SCOPE(this.id, path), id)); }

  async saveAsset(docPath, givenName, blob) {
    if (blob.size > MAX_ASSET) throw fail(413, "Images can be at most 25 MB");
    if (!blob.size) throw fail(400, "The image is empty");
    await this.ensurePermission();
    try {
      const dir = await this.dir(dirOf(docPath) ? dirOf(docPath) + "/assets" : "assets", true);
      const name = await assetName(givenName, blob.type, async (n) => {
        try { await dir.getFileHandle(n); return true; } catch { return false; }
      });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(blob);
      await w.close();
      return "assets/" + encodeURIComponent(name);
    } catch (e) { throw friendly(e); }
  }

  async readAsset(path) {
    try {
      if (path.split("/").some((s) => !s || s === ".." || s.startsWith("."))) return null;
      return await (await this.fileHandle(path)).getFile();
    } catch { return null; }
  }
}
