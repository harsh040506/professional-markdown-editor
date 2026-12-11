// Sync across devices: the engine (src/client/sync/engine.js) between fake devices and a fake Drive, and
// the requests the Drive client (src/client/sync/drive.js) sends, with fetch replaced.
import { syncOnce, emptyState, recordChange, conflictName } from "../src/client/sync/engine.js";
import { DriveRemote, looksLikeClientId } from "../src/client/sync/drive.js";

let failed = 0, passed = 0;
const check = (name, ok, extra) => { if (ok) passed++; else { failed++; console.log("FAIL " + name + (extra !== undefined ? "  → " + JSON.stringify(extra) : "")); } };

// A device's library: like library.js, mtime grows on every write and a stale base is refused with 409.
class FakeLocal {
  constructor() { this.files = new Map(); this.assets = new Map(); this.clock = 1000; this.history = []; }
  async list() { return [...this.files.values()].map(({ path, mtime }) => ({ path, mtime })); }
  async read(p) { const f = this.files.get(p); if (!f) throw Object.assign(new Error("missing"), { status: 404 }); return { ...f }; }
  async write(p, content, base, force) {
    const e = this.files.get(p);
    if (e && !force) { if (base == null) throw Object.assign(new Error("exists"), { status: 409 }); if (e.mtime !== base) throw Object.assign(new Error("changed"), { status: 409 }); }
    if (e) this.history.push({ path: p, content: e.content });
    const f = { path: p, content, mtime: ++this.clock };
    this.files.set(p, f); return { path: p, mtime: f.mtime };
  }
  edit(p, content) { return this.write(p, content, null, true); }
  async remove(p) { this.files.delete(p); }
  async rename(a, b) { const f = this.files.get(a); this.files.delete(a); this.files.set(b, { ...f, path: b }); return { path: b, mtime: f.mtime }; }
  async listAssets() { return [...this.assets.keys()]; }
  async readAsset(p) { return this.assets.get(p) || null; }
  async writeAsset(p, b) { this.assets.set(p, b); }
}
// Google Drive's app folder: ids, names and a version that grows on every change.
class FakeDrive {
  constructor() { this.files = new Map(); this.n = 0; this.calls = []; }
  async list() { return [...this.files.values()].map(({ id, name, version, kind }) => ({ id, name, version: String(version), kind })); }
  async download(id) { this.calls.push("download"); const f = this.files.get(id); if (!f) throw Object.assign(new Error("gone"), { status: 404 }); return f.body; }
  async create(name, kind, body) { this.calls.push("create"); const id = "id" + ++this.n; this.files.set(id, { id, name, kind, body, version: 1 }); return { id, version: "1" }; }
  async update(id, body) { this.calls.push("update"); const f = this.files.get(id); f.body = body; f.version++; return { id, version: String(f.version) }; }
  async rename(id, name) { const f = this.files.get(id); if (!f) throw Object.assign(new Error("gone"), { status: 404 }); f.name = name; f.version++; return { id, version: String(f.version) }; }
  async remove(id) { if (!this.files.delete(id)) throw Object.assign(new Error("gone"), { status: 404 }); }
  byName(n) { return [...this.files.values()].find((f) => f.name === n); }
}
const device = () => ({ local: new FakeLocal(), state: emptyState(), changes: [] });
const sync = (d, remote, extra = {}) => syncOnce({ local: d.local, remote, state: d.state, onChange: (c) => d.changes.push(c), ...extra });
const text = (d, p) => d.local.files.get(p) && d.local.files.get(p).content;

const drive = new FakeDrive();
const A = device(), B = device();

// first sync: A's documents go up, B receives them
await A.local.edit("notes.md", "# Notes\n");
await A.local.edit("work/plan.md", "Plan\n");
let r = await sync(A, drive);
check("A uploads its two documents", r.up === 2 && drive.files.size === 2, r);
r = await sync(B, drive);
check("B receives them", r.down === 2 && text(B, "notes.md") === "# Notes\n" && text(B, "work/plan.md") === "Plan\n", r);
let calls = drive.calls.length;
r = await sync(A, drive);
check("nothing to do when nothing changed", r.up === 0 && r.down === 0 && drive.calls.length === calls, r);

// an edit on one side
await A.local.edit("notes.md", "# Notes\nmore\n");
r = await sync(A, drive);
check("A sends its edit", r.up === 1 && drive.byName("notes.md").body === "# Notes\nmore\n", r);
r = await sync(B, drive);
check("B takes it", r.down === 1 && text(B, "notes.md") === "# Notes\nmore\n", r);
check("B's old text is kept in its history", B.local.history.some((h) => h.path === "notes.md" && h.content === "# Notes\n"));
check("the open document hears about it", B.changes.some((c) => c.type === "saved" && c.path === "notes.md"));

// both sides change the same document
await A.local.edit("notes.md", "from A\n");
await B.local.edit("notes.md", "from B\n");
await sync(A, drive);
r = await sync(B, drive);
check("a clash keeps both texts", r.conflicts.length === 1 && text(B, "notes.md") === "from B\n" && text(B, "notes (other device).md") === "from A\n", r);
check("B's text is what Drive has under the name", drive.byName("notes.md").body === "from B\n");
await sync(B, drive); // sends the copy
r = await sync(A, drive);
check("A ends up with both", text(A, "notes.md") === "from B\n" && text(A, "notes (other device).md") === "from A\n", r);

// same edit on both sides is no clash
await A.local.edit("work/plan.md", "Same\n");
await B.local.edit("work/plan.md", "Same\n");
await sync(A, drive);
r = await sync(B, drive);
check("identical edits are not a clash", r.conflicts.length === 0 && !B.local.files.has("work/plan (other device).md"), r);

// a rename on A
await A.local.rename("work/plan.md", "work/roadmap.md");
recordChange(A.state, { type: "renamed", from: "work/plan.md", to: "work/roadmap.md" });
r = await sync(A, drive);
check("A renames the Drive file, not a new upload", drive.byName("work/roadmap.md") && !drive.byName("work/plan.md") && drive.files.size === 3, [...drive.files.values()].map((f) => f.name));
r = await sync(B, drive);
check("B renames its copy", text(B, "work/roadmap.md") === "Same\n" && !B.local.files.has("work/plan.md") && B.changes.some((c) => c.type === "renamed"), r);

// a deletion on A
await A.local.remove("notes (other device).md");
recordChange(A.state, { type: "removed", path: "notes (other device).md" });
r = await sync(A, drive);
check("A deletes it from Drive", r.removed === 1 && !drive.byName("notes (other device).md"), r);
r = await sync(B, drive);
check("B deletes its unedited copy", !B.local.files.has("notes (other device).md") && B.changes.some((c) => c.type === "removed"), r);

// a deletion on A while B edited the same document: B's edit wins
await A.local.edit("keep.md", "v1\n");
await sync(A, drive); await sync(B, drive);
await A.local.remove("keep.md"); recordChange(A.state, { type: "removed", path: "keep.md" });
await sync(A, drive);
await B.local.edit("keep.md", "v2 from B\n");
r = await sync(B, drive);
check("an edited document deleted elsewhere is sent again", text(B, "keep.md") === "v2 from B\n" && drive.byName("keep.md") && drive.byName("keep.md").body === "v2 from B\n", r);
r = await sync(A, drive);
check("and comes back on A", text(A, "keep.md") === "v2 from B\n", r);

// a browser that lost its storage does not wipe the other devices
const before = drive.files.size;
B.local.files.clear();
r = await sync(B, drive);
check("missing without a recorded deletion: downloaded again", drive.files.size === before && text(B, "work/roadmap.md") === "Same\n" && text(B, "keep.md") === "v2 from B\n", r);

// a deletion made while the sync ran is not undone
await B.local.remove("keep.md");
r = await sync(B, drive, { pendingPaths: async () => new Set(["keep.md"]) });
check("a deletion in flight is not downloaded again", !B.local.files.has("keep.md") && drive.byName("keep.md"), r);
recordChange(B.state, { type: "removed", path: "keep.md" });
await sync(B, drive);
check("and is sent next time", !drive.byName("keep.md"));

// a sync interrupted by an edit picks it up next time (stale base → 409 skipped)
await A.local.edit("work/roadmap.md", "A edit\n");
await sync(A, drive);
const realWrite = B.local.write.bind(B.local);
B.local.write = async (p, c, base, force) => { if (p === "work/roadmap.md" && !force) throw Object.assign(new Error("changed"), { status: 409 }); return realWrite(p, c, base, force); };
r = await sync(B, drive);
check("an edit during sync is not overwritten", r.errors.length === 0 && text(B, "work/roadmap.md") === "Same\n", r);
B.local.write = realWrite;
r = await sync(B, drive);
check("and the download happens next time", text(B, "work/roadmap.md") === "A edit\n", r);

// two devices that started apart: the same first document on both
const C = device(), drive2 = new FakeDrive();
const D = device();
await C.local.edit("Welcome.md", "hello\n"); await D.local.edit("Welcome.md", "hello\n");
await sync(C, drive2);
r = await sync(D, drive2);
check("the same document on both devices joins up", r.conflicts.length === 0 && drive2.files.size === 1, r);
await D.local.edit("Mine.md", "d\n"); await C.local.edit("Mine.md", "c\n");
await sync(C, drive2);
r = await sync(D, drive2);
check("a different one with the same name keeps both", r.conflicts.length === 1 && text(D, "Mine (other device).md") === "c\n", r);

// images
const img = new Blob(["png"], { type: "image/png" });
A.local.assets.set("assets/a.png", img);
r = await sync(A, drive);
check("an image goes up", [...drive.files.values()].some((f) => f.kind === "asset" && f.name === "assets/a.png"), r);
r = await sync(B, drive);
check("and comes down", B.local.assets.get("assets/a.png") === img, r);

// pending operations survive a failure and keep their order
const E = device(), drive3 = new FakeDrive();
await E.local.edit("x.md", "x\n"); await sync(E, drive3);
await E.local.remove("x.md");
recordChange(E.state, { type: "removed", path: "x.md" });
const realRemove = drive3.remove.bind(drive3);
drive3.remove = async () => { throw Object.assign(new Error("offline"), { status: 503 }); };
r = await sync(E, drive3);
check("a failed deletion is kept to retry", E.state.pending.length === 1 && r.errors.length === 1, r);
drive3.remove = realRemove;
await sync(E, drive3);
check("and is sent when back online", E.state.pending.length === 0 && drive3.files.size === 0);

check("conflict names", conflictName("a/b.md", new Set()) === "a/b (other device).md"
  && conflictName("a/b.md", new Set(["a/b (other device).md"])) === "a/b (other device 2).md"
  && conflictName("README", new Set()) === "README (other device)");
check("client ID shape", looksLikeClientId("123456789012-abcdef123.apps.googleusercontent.com") && !looksLikeClientId("hello") && !looksLikeClientId("x.apps.googleusercontent.com.evil.com"));

// The Drive client's requests
const sent = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), init });
  const u = String(url);
  if (u.includes("pageToken=p2")) return Response.json({ files: [{ id: "3", name: "c.md", version: 5 }] });
  if (u.startsWith("https://www.googleapis.com/drive/v3/files?")) return Response.json({ nextPageToken: "p2", files: [{ id: "1", name: "a.md", version: 2 }, { id: "2", name: "assets/x.png", version: 1, appProperties: { kind: "asset" } }] });
  if (u.includes("/upload/")) return Response.json({ id: "9", version: 1 });
  if (u.includes("alt=media")) return new Response("body text");
  if (init.method === "DELETE") return new Response(null, { status: 204 });
  return Response.json({ error: { message: "nope" } }, { status: 403 });
};
const dr = new DriveRemote(() => ({ token: "tok", exp: Date.now() + 1e6 }));
const listed = await dr.list();
check("list reads every page and the kind", listed.length === 3 && listed[1].kind === "asset" && listed[0].kind === "doc" && listed[2].version === "5", listed);
check("list stays in the app folder", sent[0].url.includes("spaces=appDataFolder") && sent[0].init.headers.Authorization === "Bearer tok");
const created = await dr.create("notes/a.md", "doc", "héllo\n");
const up = sent[sent.length - 1];
const bodyText = await up.init.body.text();
check("create is one multipart upload into the app folder", created.id === "9" && up.init.method === "POST" && up.url.includes("uploadType=multipart")
  && /multipart\/related; boundary=/.test(up.init.headers["Content-Type"]) && bodyText.includes('"parents":["appDataFolder"]') && bodyText.includes('"kind":"doc"') && bodyText.includes("héllo"), bodyText);
await dr.update("9", "new");
check("update patches the same file", sent[sent.length - 1].init.method === "PATCH" && sent[sent.length - 1].url.includes("/files/9?uploadType=multipart"));
check("download as text", (await dr.download("1", "doc")) === "body text");
await dr.remove("1");
check("remove", sent[sent.length - 1].init.method === "DELETE");
let err = null; try { await dr.rename("1", "b.md"); } catch (e) { err = e; }
check("errors carry Google's message and status", err && err.status === 403 && /nope/.test(err.message), err && err.message);
const signedOut = new DriveRemote(() => null);
err = null; try { await signedOut.list(); } catch (e) { err = e; }
check("signed out is a 401 without a request", err && err.status === 401);

console.log("sync: " + passed + " passed" + (failed ? ", " + failed + " FAILED" : ""));
process.exit(failed ? 1 : 0);
