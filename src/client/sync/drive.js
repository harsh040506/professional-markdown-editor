/**
 * Google Drive as the remote side of sync (engine.js), and the Google sign-in it needs.
 *
 * Where the files go: Drive's appDataFolder, a hidden folder that only this app (this OAuth client ID)
 * can see. It does not show up in drive.google.com, other apps cannot read it, and this app cannot read
 * anything else in the Drive: the only permission asked for is drive.appdata. Each document is one Drive
 * file named after its path ("notes/todo.md"); images are files with appProperties.kind = "asset".
 *
 * Sign-in: Google's OAuth 2.0 flow for browser apps, in a popup. The popup comes back to oauth.html on this
 * site (public/oauth.html), which passes the access token to the app over a BroadcastChannel; the page's
 * Cross-Origin-Opener-Policy cuts the popup off from window.opener, so postMessage cannot be used. No
 * Google script is loaded, so the Content-Security-Policy stays script-src 'self'. Access tokens last
 * about an hour and there is no refresh token in this flow, so after that sync waits for a click on
 * "Sync now", which reopens the popup (it closes by itself once access was granted before).
 *
 * The client ID is not a secret: it only says which app is asking. It comes from the build
 * (MDE_GOOGLE_CLIENT_ID, see docs/sync.md) or is pasted into the Sync dialog.
 */
/* global __GOOGLE_CLIENT_ID__ */

// The only Drive access asked for: the app's own hidden folder, never the rest of the person's Drive.
export const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const TOKEN_KEY = "mde:google-token";

export const builtInClientId = () => (typeof __GOOGLE_CLIENT_ID__ === "string" ? __GOOGLE_CLIENT_ID__ : "");
// The address Google sends the popup back to; it has to be listed in the client's "Authorized redirect URIs".
export const redirectUri = () => new URL("oauth.html", document.baseURI).href;
export const appOrigin = () => location.origin;

export const looksLikeClientId = (id) => /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(String(id || "").trim());

/* ---------- token ---------- */

// The token is kept in this browser (localStorage) until it expires, so other tabs and reloads can use it.
// It can only reach this app's hidden folder.
export function storedToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || "null");
    return t && t.token && t.exp > Date.now() + 60_000 ? t : null;
  } catch { return null; }
}
// Drops the stored access token, so the next sync needs a new sign-in.
export function forgetToken() { try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } }

/**
 * Opens Google's sign-in popup and resolves with the access token. Must run from a click, or the browser
 * blocks the popup. Rejects with .code "popup-blocked", "cancelled", "denied" or "timeout".
 */
export function signIn(clientId, { hint } = {}) {
  const state = crypto.randomUUID();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId.trim(), redirect_uri: redirectUri(), response_type: "token", scope: SCOPE,
    state, include_granted_scopes: "true", ...(hint ? { login_hint: hint } : {})
  }).toString();
  return new Promise((resolve, reject) => {
    const err = (code, message) => Object.assign(new Error(message), { code });
    const ch = new BroadcastChannel("mde-oauth");
    let timer = 0;
    const done = () => { ch.close(); clearTimeout(timer); };
    ch.onmessage = (e) => {
      const m = e.data || {};
      if (m.state !== state) return;
      done();
      if (m.error) return reject(err(m.error === "access_denied" ? "denied" : "failed", m.error === "access_denied" ? "Google access was not granted" : "Google sign-in failed: " + m.error));
      if (!m.access_token) return reject(err("failed", "Google sign-in returned no access"));
      const granted = String(m.scope || "").split(" ");
      if (m.scope && !granted.includes(SCOPE)) return reject(err("denied", "Google access to the app folder was not granted"));
      const t = { token: m.access_token, exp: Date.now() + (Number(m.expires_in) || 3600) * 1000 };
      try { localStorage.setItem(TOKEN_KEY, JSON.stringify(t)); } catch { /* memory only */ }
      resolve(t);
    };
    const w = window.open(url.href, "mde-google-sign-in", "popup,width=500,height=640");
    if (!w) { done(); return reject(err("popup-blocked", "The browser blocked the Google sign-in window. Allow pop-ups for this site and try again.")); }
    timer = setTimeout(() => { done(); reject(err("timeout", "Google sign-in did not finish")); }, 5 * 60_000);
  });
}

/* ---------- Drive files in appDataFolder ---------- */

// The files in the app folder, as the sync engine sees the remote side: list, download, create, update,
// rename and remove. Each call takes a fresh token from getToken.
export class DriveRemote {
  constructor(getToken) { this.getToken = getToken; }

  async call(url, init = {}, as = "json") {
    const t = this.getToken();
    if (!t) throw Object.assign(new Error("Signed out of Google"), { status: 401 });
    const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + t.token } });
    if (res.status === 401) forgetToken();
    if (!res.ok) {
      let msg = res.statusText;
      try { const j = await res.json(); msg = (j.error && j.error.message) || msg; } catch { /* not json */ }
      throw Object.assign(new Error("Google Drive: " + msg), { status: res.status });
    }
    if (as === "none" || res.status === 204) return null;
    return as === "text" ? res.text() : as === "blob" ? res.blob() : res.json();
  }

  async list() {
    const out = [];
    let pageToken = "";
    do {
      const q = new URLSearchParams({ spaces: "appDataFolder", q: "trashed = false", pageSize: "1000",
        fields: "nextPageToken,files(id,name,version,appProperties)", ...(pageToken ? { pageToken } : {}) });
      const j = await this.call(API + "?" + q);
      for (const f of j.files || []) out.push({ id: f.id, name: f.name, version: String(f.version), kind: (f.appProperties && f.appProperties.kind) || "doc" });
      pageToken = j.nextPageToken || "";
    } while (pageToken);
    return out;
  }

  download(id, kind) { return this.call(API + "/" + encodeURIComponent(id) + "?alt=media", {}, kind === "asset" ? "blob" : "text"); }

  create(name, kind, body) {
    return this.upload("POST", UPLOAD, { name, parents: ["appDataFolder"], appProperties: { kind } }, body);
  }
  update(id, body) { return this.upload("PATCH", UPLOAD + "/" + encodeURIComponent(id), {}, body); }
  async rename(id, name) {
    const r = await this.call(API + "/" + encodeURIComponent(id) + "?fields=id,version", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    return { id: r.id, version: String(r.version) };
  }
  remove(id) { return this.call(API + "/" + encodeURIComponent(id), { method: "DELETE" }, "none"); }

  // Metadata and content in one request (multipart) up to 4 MB; larger images use a resumable upload.
  async upload(method, url, meta, body) {
    const blob = typeof body === "string" ? new Blob([body], { type: "text/markdown; charset=utf-8" }) : body;
    const type = blob.type || "application/octet-stream";
    let r;
    if (blob.size <= 4 * 1024 * 1024) {
      const boundary = "mde" + crypto.randomUUID().replace(/-/g, "");
      const multipart = new Blob([
        "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(meta) + "\r\n",
        "--" + boundary + "\r\nContent-Type: " + type + "\r\n\r\n", blob, "\r\n--" + boundary + "--"
      ]);
      r = await this.call(url + "?uploadType=multipart&fields=id,version", { method, headers: { "Content-Type": "multipart/related; boundary=" + boundary }, body: multipart });
    } else {
      const t = this.getToken();
      const start = await fetch(url + "?uploadType=resumable&fields=id,version", {
        method, headers: { Authorization: "Bearer " + (t && t.token), "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type }, body: JSON.stringify(meta)
      });
      if (!start.ok || !start.headers.get("Location")) throw Object.assign(new Error("Google Drive: the upload could not start"), { status: start.status });
      r = await this.call(start.headers.get("Location"), { method: "PUT", headers: { "Content-Type": type }, body: blob });
    }
    return { id: r.id, version: String(r.version) };
  }
}
