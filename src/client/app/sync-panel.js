/**
 * The "Sync across devices" dialog (More menu): turns Google Drive sync on or off and shows how it went.
 * The work is done by sync/sync.js; this file is only the window around it.
 */
import { h, svg } from "../ui/dom.js";
import { dialog, textField, toast, confirmDialog, copyText } from "../ui/overlay.js";
import { redirectUri, appOrigin, looksLikeClientId } from "../sync/drive.js";

// "just now", "5 minutes ago" …: when sync last ran, for the dialog and the status line.
export function ago(t) {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "just now";
  if (s < 90) return "a minute ago";
  if (s < 3600) return Math.round(s / 60) + " minutes ago";
  if (s < 5400) return "an hour ago";
  if (s < 86400) return Math.round(s / 3600) + " hours ago";
  return new Date(t).toLocaleString();
}

const copyRow = (label, value) => h("div", { class: "sync-copy" },
  h("span", { class: "field-label" }, label),
  h("div", { class: "sync-copy-row" },
    h("code", null, value),
    h("button", { class: "icon-btn", type: "button", "data-tip": "Copy", "aria-label": "Copy " + label, onclick: () => copyText(value) }, svg("Copy", 15))));

// Opens the dialog for the sync controller made by createSync (sync/sync.js).
export function openSyncDialog(sync, { guideUrl }) {
  const st = sync.status();
  if (!st.on) return setup(sync, st, guideUrl);
  const line = h("p", { class: "dialog-text" });
  const show = () => {
    const s = sync.status();
    line.replaceChildren(...[
      s.running ? "Syncing…" : "Last synced " + ago(s.last) + ".",
      s.error ? h("span", { class: "sync-error" }, " " + s.error) : null,
      !s.signedIn && !s.running ? " Google asks you to sign in again about once an hour; Sync now does that." : null].filter(Boolean));
  };
  show();
  dialog({
    title: "Sync across devices", width: 460,
    body: h("div", null,
      h("p", { class: "dialog-text" }, "Your browser library is kept the same on every device where you turn on sync with the same Google account. Folders opened from this computer are not synced."),
      line),
    actions: [
      { label: "Turn off sync", run: async (close) => {
        const ok = await confirmDialog({ title: "Turn off sync?", message: "Your documents stay on this device and in Google Drive. Other devices keep syncing with each other until you turn it off there too.", confirm: "Turn off" });
        if (!ok) return;
        await sync.turnOff(); close(); toast("Sync is off on this device");
      } },
      { label: "Sync now", variant: "primary", icon: "Sync", run: async (close, b) => {
        b.disabled = true;
        const p = sync.syncNow({ interactive: true });
        show();
        try { await p; toast("Synced", { kind: "success" }); close(); }
        catch (e) { toast(e.message, { kind: "error", timeout: 6000 }); }
        finally { b.disabled = false; show(); }
      } }
    ]
  });
}

function setup(sync, st, guideUrl) {
  const field = st.builtIn ? null : textField({ label: "Google OAuth client ID", value: st.clientId, placeholder: "1234567890-abc…apps.googleusercontent.com", mono: true });
  const err = h("div", { class: "field-error" });
  dialog({
    title: "Sync across devices", width: 500,
    body: h("div", null,
      h("p", { class: "dialog-text" }, "Keep your browser library the same on your phone, laptop and any other device. Sign in with the same Google account on each one."),
      h("p", { class: "dialog-text" }, "Documents and images go to a hidden app folder in your Google Drive. Only this editor can see that folder, and the editor can't see the rest of your Drive. There is no server in between."),
      field ? h("div", { class: "sync-setup" },
        h("p", { class: "dialog-text" }, "This copy of the editor needs a Google client ID first. It's free and takes about five minutes. ",
          h("a", { href: guideUrl, target: "_blank", rel: "noopener noreferrer" }, "How to get one"), "."),
        copyRow("Authorized JavaScript origin", appOrigin()),
        copyRow("Authorized redirect URI", redirectUri()),
        field.el, err) : null),
    actions: [
      { label: "Sign in with Google", variant: "primary", icon: "Sync", run: async (close, b) => {
        err.textContent = "";
        const id = field ? field.value.trim() : null;
        if (field && !looksLikeClientId(id)) { err.textContent = "A client ID looks like 1234567890-abc123.apps.googleusercontent.com"; return; }
        b.disabled = true;
        try {
          const out = await sync.turnOn(id);
          close();
          toast(out ? "Sync is on. " + summary(out) : "Sync is on", { kind: "success", timeout: 5000 });
        } catch (e) { err.textContent = e.message; }
        finally { b.disabled = false; }
      } }
    ]
  });
}

// One line on what a sync did, such as "2 sent, 1 received.", for the message after it finishes.
export function summary(out) {
  const parts = [];
  if (out.up) parts.push(out.up + " sent");
  if (out.down) parts.push(out.down + " received");
  if (out.removed) parts.push(out.removed + " removed");
  return parts.length ? parts.join(", ") + "." : "Everything was already up to date.";
}
