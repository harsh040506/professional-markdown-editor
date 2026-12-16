/**
 * Two-way sync between the browser library and a remote folder (Google Drive's hidden app folder, see
 * drive.js). Written against two small interfaces so it can be tested without a browser or a network:
 *
 *   local   list() [{path, mtime}], read(path) {content, mtime}, write(path, content, baseMtime, force),
 *           remove(path), rename(from, to), listAssets() [path], readAsset(path) Blob, writeAsset(path, blob)
 *   remote  list() [{id, name, version, kind}], download(id, kind) string|Blob, create(name, kind, body)
 *           {id, version}, update(id, body) {id, version}, rename(id, name) {id, version}, remove(id)
 *
 * The state remembers, for each synced document, the remote file's id and version and the local mtime at
 * the last sync. Comparing both sides with it tells which side changed:
 *   only this side        upload           only the other side   download (the old text stays in History)
 *   both, same text       nothing to do    both, different text  keep both: the other device's text is
 *                                                                saved beside it as "name (other device).md"
 * Deletions and renames made here are recorded as they happen (state.pending) and sent first. A document
 * missing here without such a record is downloaded again, never deleted from the other devices, so a
 * browser that clears its storage cannot wipe the copies elsewhere. A document deleted elsewhere is
 * removed here only if it was not edited here since the last sync.
 * Images are copied both ways by name and never deleted: their names are unique, so they do not conflict.
 */

// The sync state of a device that has never synced: no file recorded as synced, nothing waiting to be sent.
export const emptyState = () => ({ files: {}, pending: [] });

// A free name beside `path` for the other device's text: "a/b.md" → "a/b (other device).md", then "(other device 2)".
export function conflictName(path, taken) {
  const m = /^(.*?)(\.[^./]+)?$/.exec(path);
  const base = m[1], ext = m[2] || "";
  for (let i = 1; ; i++) {
    const p = base + " (other device" + (i > 1 ? " " + i : "") + ")" + ext;
    if (!taken.has(p.toLowerCase())) return p;
  }
}

/**
 * Records a deletion or rename made in the library, to be sent on the next sync.
 * @param {{files: object, pending: Array}} state
 */
export function recordChange(state, change) {
  if (change.type === "removed") state.pending.push({ op: "remove", path: change.path });
  if (change.type === "renamed") state.pending.push({ op: "rename", from: change.from, to: change.to });
  return state;
}

/**
 * Runs one sync. Mutates `state` and calls `save(state)` after each step, so an interrupted sync resumes
 * where it stopped. `onChange` hears about documents sync changed here ({type: saved|removed|renamed});
 * `pendingPaths` returns the paths of deletions and renames made here since the sync started.
 * Returns a summary {up, down, removed, conflicts, errors}.
 */
export async function syncOnce({ local, remote, state, save = async () => {}, onChange = () => {}, pendingPaths = async () => new Set() }) {
  const out = { up: 0, down: 0, removed: 0, conflicts: [], errors: [] };
  const files = state.files;
  const note = (e, path) => out.errors.push((path ? path + ": " : "") + (e && e.message ? e.message : String(e)));

  // 1. Deletions and renames made here.
  while (state.pending.length) {
    const p = state.pending[0];
    try {
      if (p.op === "remove" && files[p.path]) {
        await remote.remove(files[p.path].id).catch((e) => { if (e.status !== 404) throw e; });
        delete files[p.path]; out.removed++;
      } else if (p.op === "rename" && files[p.from]) {
        const s = files[p.from];
        try { const r = await remote.rename(s.id, p.to); files[p.to] = { ...s, version: r.version }; }
        catch (e) { if (e.status !== 404) throw e; }
        delete files[p.from];
      }
    } catch (e) { note(e, p.path || p.from); break; }
    state.pending.shift();
    await save(state);
  }
  if (state.pending.length) return out; // try again later, in order

  let remoteList = await remote.list();
  const docs = remoteList.filter((r) => r.kind !== "asset");
  const byId = new Map(docs.map((r) => [r.id, r]));

  let localList = await local.list();
  let localBy = new Map(localList.map((f) => [f.path, f]));

  // 2. Renames made on another device: the same remote file now has another name.
  for (const [path, s] of Object.entries(files)) {
    const r = byId.get(s.id);
    if (!r || r.name === path) continue;
    const l = localBy.get(path);
    if (l && l.mtime === s.mtime && !localBy.has(r.name)) {
      try {
        const moved = await local.rename(path, r.name);
        files[r.name] = { id: s.id, version: s.version, mtime: moved.mtime };
        delete files[path];
        onChange({ type: "renamed", from: path, to: r.name });
        await save(state);
      } catch (e) { note(e, path); }
    } else delete files[path]; // edited here: it is uploaded again under its own name below
  }
  localList = await local.list();
  localBy = new Map(localList.map((f) => [f.path, f]));
  const remoteBy = new Map(docs.map((r) => [r.name, r]));
  const taken = new Set([...localBy.keys(), ...remoteBy.keys()].map((p) => p.toLowerCase()));

  const upload = async (path) => {
    const { content, mtime } = await local.read(path);
    const s = files[path];
    const r = s ? await remote.update(s.id, content) : await remote.create(path, "doc", content);
    files[path] = { id: r.id, version: r.version, mtime };
    out.up++;
  };
  const download = async (path, r, baseMtime, force) => {
    const text = await remote.download(r.id, "doc");
    const w = await local.write(path, text, baseMtime, force);
    files[path] = { id: r.id, version: r.version, mtime: w.mtime };
    out.down++;
    onChange({ type: "saved", path, mtime: w.mtime });
  };

  // 3. Each document on either side.
  const paths = new Set([...localBy.keys(), ...remoteBy.keys(), ...Object.keys(files)]);
  for (const path of [...paths].sort()) {
    const l = localBy.get(path), r = remoteBy.get(path), s = files[path];
    try {
      if (l && !r && !s) await upload(path);
      else if (!l && r && !s) await download(path, r, null, true);
      else if (l && r && !s) {
        // the same name was created on both sides before they ever synced
        const text = await remote.download(r.id, "doc");
        const mine = await local.read(path);
        if (text === mine.content) files[path] = { id: r.id, version: r.version, mtime: mine.mtime };
        else await keepBoth(path, r, text);
      } else if (l && r && s) {
        const localChanged = l.mtime !== s.mtime, remoteChanged = r.version !== s.version;
        if (localChanged && !remoteChanged) await upload(path);
        else if (!localChanged && remoteChanged) await download(path, r, l.mtime, false);
        else if (localChanged && remoteChanged) {
          const text = await remote.download(r.id, "doc");
          const mine = await local.read(path);
          if (text === mine.content) files[path] = { id: r.id, version: r.version, mtime: mine.mtime };
          else await keepBoth(path, r, text);
        }
      } else if (l && !r && s) {
        // deleted on another device
        if (l.mtime === s.mtime) { await local.remove(path); delete files[path]; out.removed++; onChange({ type: "removed", path }); }
        else { delete files[path]; await upload(path); }
      } else if (!l && r && s) {
        // missing here without a recorded deletion (cleared browser data): fetch it again, unless it was
        // deleted or renamed here while this sync ran (sent next time)
        if (!(await pendingPaths()).has(path)) await download(path, r, null, true);
      } else if (!l && !r && s) delete files[path];
    } catch (e) {
      if (e && e.status === 409) continue; // edited here while syncing: picked up next time
      note(e, path);
    }
    await save(state);
  }

  // Both sides changed: this side keeps its name and is uploaded; the other side's text is kept beside it.
  async function keepBoth(path, r, text) {
    const other = conflictName(path, taken);
    taken.add(other.toLowerCase());
    const w = await local.write(other, text, null, false);
    onChange({ type: "saved", path: other, mtime: w.mtime });
    files[path] = { id: r.id, version: r.version, mtime: -1 }; // forces the upload below
    await upload(path);
    out.conflicts.push({ path, copy: other });
  }

  // 4. Images, by name, both ways.
  try {
    const remoteAssets = new Map(remoteList.filter((r) => r.kind === "asset").map((r) => [r.name, r]));
    const localAssets = new Set(await local.listAssets());
    for (const path of localAssets) {
      if (remoteAssets.has(path)) continue;
      try { const blob = await local.readAsset(path); if (blob) { await remote.create(path, "asset", blob); out.up++; } } catch (e) { note(e, path); }
    }
    for (const [path, r] of remoteAssets) {
      if (localAssets.has(path)) continue;
      try { await local.writeAsset(path, await remote.download(r.id, "asset")); out.down++; } catch (e) { note(e, path); }
    }
  } catch (e) { note(e); }

  return out;
}
