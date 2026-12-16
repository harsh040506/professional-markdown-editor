/**
 * The browser library: documents and images kept in this browser's IndexedDB. This is the default
 * storage, so the app works everywhere with nothing to set up, and nothing ever leaves the computer.
 *
 * Interface: see storage/common.js. A save and its version are written in one transaction, so a crash
 * or a second tab can never leave one without the other. mtime is the save time in milliseconds, made
 * strictly increasing per file, which is what the conflict check compares.
 *
 * Browsers may clear site data when storage is scarce; store.requestPersistence() asks them not to, and
 * the UI points people at folder mode and at Download for backups.
 */
import { run, wrap } from "./idb.js";
import { snapshot, listVersions, readVersion, dropVersions, moveVersions } from "./versions.js";
import { checkDocPath, dirOf, assetName, fail, friendly, samePathIgnoringCase, MAX_ASSET } from "./common.js";

const SCOPE = (path) => "library:" + path;

// Documents kept in this browser's IndexedDB. Same interface as FolderBackend.
export class LibraryBackend {
  kind = "library";
  id = "library";
  rootName = "Browser library";

  async list() {
    const all = await run(["files"], "readonly", (f) => wrap(f.getAll()));
    return all.map(({ path, size, mtime }) => ({ path, size, mtime }))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));
  }

  async read(path) {
    let rec;
    try { rec = await run(["files"], "readonly", (f) => wrap(f.get(path))); } catch (e) { throw friendly(e); }
    if (!rec) throw fail(404, "File not found");
    return { path: rec.path, content: rec.content, mtime: rec.mtime };
  }

  // The file's date (mtime), or null when it does not exist.
  async stat(path) {
    try { const rec = await run(["files"], "readonly", (f) => wrap(f.get(path))); return rec ? rec.mtime : null; } catch { return null; }
  }

  async write(path, content, baseMtime, force = false) {
    const p = checkDocPath(path);
    if (typeof content !== "string") throw fail(400, "Missing content");
    try {
      return await run(["files", "versions"], "readwrite", async (files, versions) => {
        const existing = await wrap(files.get(p));
        if (existing && !force) {
          if (baseMtime == null) throw fail(409, "A file with that name already exists");
          if (existing.mtime !== baseMtime) throw fail(409, "The file changed in another tab");
        }
        if (existing && existing.content !== content) await snapshot(versions, SCOPE(p), existing.content);
        const mtime = Math.max(Date.now(), existing ? existing.mtime + 1 : 0);
        await wrap(files.put({ path: p, content, mtime, size: new Blob([content]).size }));
        return { path: p, mtime };
      });
    } catch (e) { throw friendly(e); }
  }

  // Called after a deletion or rename made in the app (not by sync), so sync can send it to other devices.
  onChange = null;

  async remove(path, { fromSync = false } = {}) {
    try {
      await run(["files", "versions"], "readwrite", async (files, versions) => {
        await wrap(files.delete(path));
        await dropVersions(versions, SCOPE(path));
      });
    } catch (e) { throw friendly(e); }
    if (!fromSync && this.onChange) this.onChange({ type: "removed", path });
  }

  /**
   * Renames (or moves) a document in one transaction: the record moves to the new path with its mtime
   * unchanged and its version history follows. Rejects with 404 when the document is gone and 409 when
   * another document already has the new name. Images stay where they are (the shell copies them when
   * the folder changes, see relocateImages in app/main.js).
   * @returns {Promise<{path: string, mtime: number}>}
   */
  async rename(from, to, { fromSync = false } = {}) {
    const a = checkDocPath(from), b = checkDocPath(to);
    if (a === b) return this.read(a).then((f) => ({ path: f.path, mtime: f.mtime }));
    try {
      return await run(["files", "versions"], "readwrite", async (files, versions) => {
        const rec = await wrap(files.get(a));
        if (!rec) throw fail(404, "File not found");
        // the library is case-sensitive, but a name differing only in case would collide in a folder
        // or on download, so it counts as taken unless it is this very document
        const keys = await wrap(files.getAllKeys());
        if (keys.some((k) => k !== a && samePathIgnoringCase(k, b))) throw fail(409, "A document with that name already exists");
        await wrap(files.put({ ...rec, path: b }));
        await wrap(files.delete(a));
        await moveVersions(versions, SCOPE(a), SCOPE(b));
        return { path: b, mtime: rec.mtime };
      }).then((r) => { if (!fromSync && this.onChange) this.onChange({ type: "renamed", from: a, to: b }); return r; });
    } catch (e) { throw friendly(e); }
  }

  history(path) { return run(["versions"], "readonly", (v) => listVersions(v, SCOPE(path))); }
  version(path, id) { return run(["versions"], "readonly", (v) => readVersion(v, SCOPE(path), id)); }

  // Stores an image next to the document, in assets/. The returned src is relative to the document.
  async saveAsset(docPath, givenName, blob) {
    if (blob.size > MAX_ASSET) throw fail(413, "Images can be at most 25 MB");
    if (!blob.size) throw fail(400, "The image is empty");
    const dir = dirOf(docPath) ? dirOf(docPath) + "/assets/" : "assets/";
    try {
      return await run(["assets"], "readwrite", async (assets) => {
        const name = await assetName(givenName, blob.type, async (n) => !!(await wrap(assets.getKey(dir + n))));
        await wrap(assets.put({ path: dir + name, blob }));
        return "assets/" + encodeURIComponent(name);
      });
    } catch (e) { throw friendly(e); }
  }

  async readAsset(path) {
    const rec = await run(["assets"], "readonly", (a) => wrap(a.get(path)));
    return rec ? rec.blob : null;
  }

  // For sync: every stored image's path, and storing one under the path it has on another device.
  listAssets() { return run(["assets"], "readonly", (a) => wrap(a.getAllKeys())); }
  async writeAsset(path, blob) {
    if (!/(^|\/)assets\/[^/]+$/.test(path) || path.split("/").some((p) => !p || p === "." || p === "..")) throw fail(400, "Not an image path");
    if (blob.size > MAX_ASSET) throw fail(413, "Images can be at most 25 MB");
    try { await run(["assets"], "readwrite", (a) => wrap(a.put({ path, blob }))); } catch (e) { throw friendly(e); }
  }
}
