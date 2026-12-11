// Google sends the sign-in popup back here with the result after "#". It is passed to the editor's tab
// over a BroadcastChannel (same site only) and removed from the address bar, then the popup closes.
// See src/client/sync/drive.js.
(function () {
  var p = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  var m = { state: p.get("state"), access_token: p.get("access_token"), expires_in: p.get("expires_in"), scope: p.get("scope"), error: p.get("error") };
  var msg = document.getElementById("msg");
  if (!m.state || !("BroadcastChannel" in window)) { msg.textContent = "Nothing to do here. You can close this window."; return; }
  var ch = new BroadcastChannel("mde-oauth");
  ch.postMessage(m);
  ch.close();
  msg.textContent = m.error ? "Google sign-in did not finish. You can close this window." : "Signed in. You can close this window.";
  setTimeout(function () { window.close(); }, 300);
})();
