/**
 * Sync across devices: keeps the browser library the same on every device signed in to the same Google
 * account (engine.js decides what moves, drive.js talks to Google Drive). Off until the user turns it
 * on in More → Sync across devices; folders opened from this computer are never synced.
 *
 * When it runs: right after it is turned on, a few seconds after a save, every two minutes while the
 * page is visible, and when the page comes back into view. Only one tab syncs at a time (Web Locks).
 * When the Google access has expired, sync waits; createSync's onNeedsSignIn lets the page offer a button.
 *
 * Stored here: the settings (localStorage "sync": {on, clientId, last, error}), the sync state (IndexedDB
 * meta "sync-state") and the deletions and renames not yet sent (meta "sync-pending").
 */
import { run, wrap, getMeta, setMeta, delMeta } from "../storage/idb.js";
import { library } from "../storage/store.js";
import { load, save as saveLocal } from "../ui/dom.js";
import { syncOnce, emptyState, recordChange } from "./engine.js";
import { DriveRemote, signIn, storedToken, forgetToken, builtInClientId } from "./drive.js";

const EVERY = 2 * 60_000;

// Makes the sync controller for this page. The callbacks tell the page when documents changed, when the
// status line should change, when Google needs a new sign-in and when two devices edited the same file.
export function createSync({ onChanged = () => {}, onStatus = () => {}, onNeedsSignIn = () => {}, onConflicts = () => {} } = {}) {
  let cfg = { on: false, clientId: "", last: 0, error: "", ...(load("sync", {}) || {}) };
  const saveCfg = () => saveLocal("sync", cfg);
  // Another tab may have turned sync on or off since this one started.
  const fresh = () => { cfg = { ...cfg, ...(load("sync", {}) || {}) }; return cfg; };
  const clientId = () => builtInClientId() || cfg.clientId;
  const remote = new DriveRemote(storedToken);
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("mde-files") : null;
  let running = null, timer = 0, soon = 0, askedSignIn = false;

  // Deletions and renames made in the library are kept until the next sync sends them.
  library.onChange = (change) => {
    if (!fresh().on) return;
    run(["meta"], "readwrite", async (m) => {
      const rec = await wrap(m.get("sync-pending"));
      const list = rec ? rec.value : [];
      recordChange({ pending: list }, change);
      await wrap(m.put({ key: "sync-pending", value: list }));
    }).then(() => later()).catch(() => {});
  };
  const takePending = () => run(["meta"], "readwrite", async (m) => {
    const rec = await wrap(m.get("sync-pending"));
    await wrap(m.delete("sync-pending"));
    return rec ? rec.value : [];
  });
  const pendingPaths = async () => new Set(((await getMeta("sync-pending").catch(() => null)) || []).flatMap((p) => [p.path, p.from, p.to]).filter(Boolean));

  // What sync changed here is announced like a save or rename in another tab, so the open document follows.
  const announce = (c) => {
    onChanged(c);
    if (!channel) return;
    if (c.type === "saved") channel.postMessage({ type: "saved", store: "library", path: c.path, mtime: c.mtime, bySync: true });
    if (c.type === "renamed") channel.postMessage({ type: "renamed", store: "library", from: c.from, to: c.to, bySync: true });
  };

  const status = () => (fresh(), { on: cfg.on, last: cfg.last, error: cfg.error, signedIn: !!storedToken(), running: !!running, clientId: clientId(), builtIn: !!builtInClientId() });
  const report = () => onStatus(status());

  async function syncNow({ interactive = false } = {}) {
    if (!fresh().on) return null;
    if (!storedToken()) {
      if (!interactive) { if (!askedSignIn) { askedSignIn = true; onNeedsSignIn(); } report(); return null; }
      await signIn(clientId());
    }
    if (running) return running;
    running = (async () => {
      report();
      const job = async () => {
        const state = (await getMeta("sync-state")) || emptyState();
        state.pending.push(...(await takePending()));
        await setMeta("sync-state", state);
        return syncOnce({
          local: localAdapter, remote, state, pendingPaths,
          save: (s) => setMeta("sync-state", s), onChange: announce
        });
      };
      try {
        const out = navigator.locks ? await navigator.locks.request("mde-sync", job) : await job();
        cfg.last = Date.now();
        cfg.error = out.errors.length ? out.errors[0] + (out.errors.length > 1 ? " (and " + (out.errors.length - 1) + " more)" : "") : "";
        if (out.conflicts.length) onConflicts(out.conflicts);
        askedSignIn = false;
        return out;
      } catch (e) {
        cfg.error = e.status === 401 ? "Google sign-in expired" : e.message || String(e);
        if (e.status === 401) { forgetToken(); if (!askedSignIn) { askedSignIn = true; onNeedsSignIn(); } }
        throw e;
      } finally {
        saveCfg(); running = null; report();
      }
    })();
    return running;
  }
  const quiet = () => syncNow().catch(() => {});
  function later(ms = 4000) { clearTimeout(soon); soon = setTimeout(quiet, ms); }

  function start() {
    clearInterval(timer);
    if (!cfg.on) return;
    timer = setInterval(() => { if (document.visibilityState === "visible") quiet(); }, EVERY);
  }
  window.addEventListener("storage", (e) => { if (e.key && /sync$/.test(e.key)) { fresh(); start(); report(); } });
  document.addEventListener("visibilitychange", () => { if (fresh().on && document.visibilityState === "visible") later(500); });
  if (channel) channel.addEventListener("message", (e) => {
    const m = e.data || {};
    if (cfg.on && !m.bySync && m.store === "library" && (m.type === "saved" || m.type === "renamed")) later();
  });

  start();
  if (cfg.on) later(1500);

  return {
    status,
    syncNow: (o) => syncNow(o),
    // Turns sync on: signs in (from a click), then runs the first sync.
    async turnOn(id) {
      if (id != null && !builtInClientId()) cfg.clientId = String(id).trim();
      await signIn(clientId());
      cfg.on = true; cfg.error = ""; saveCfg(); start();
      return syncNow();
    },
    // Turns sync off. Files stay where they are on every device; the next turn-on matches them up again.
    async turnOff() {
      cfg.on = false; cfg.error = ""; saveCfg(); clearInterval(timer); clearTimeout(soon);
      forgetToken();
      await delMeta("sync-state").catch(() => {});
      await delMeta("sync-pending").catch(() => {});
      report();
    }
  };
}

// The library as engine.js sees it: changes made by sync are not recorded as changes to send.
const localAdapter = {
  list: () => library.list(),
  read: (p) => library.read(p),
  write: (p, content, base, force) => library.write(p, content, base, force),
  remove: (p) => library.remove(p, { fromSync: true }),
  rename: (a, b) => library.rename(a, b, { fromSync: true }),
  listAssets: () => library.listAssets(),
  readAsset: (p) => library.readAsset(p),
  writeAsset: (p, blob) => library.writeAsset(p, blob)
};
