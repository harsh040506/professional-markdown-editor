# Sync across devices with Google Drive

Sync keeps the **browser library** the same on every device where you turn it on with the same Google
account: your laptop, your phone, a second browser. It is free and has no server of its own. The editor
talks straight to Google Drive from the browser.

- **Where the files go:** a hidden *app folder* in your Google Drive (Drive's `appDataFolder`). It does not
  show up on drive.google.com, other apps can't open it, and the editor can't see anything else in your
  Drive. The only permission it asks for is `drive.appdata`.
- **What syncs:** documents and images in the browser library. Folders you open from your computer don't
  sync. Use Dropbox, iCloud Drive or Google Drive for desktop on the folder itself for those.
- **When it syncs:** when you turn it on, a few seconds after you save, every two minutes while the
  editor is open, and when you come back to the tab.
- **Edits on two devices at once:** nothing is lost. The device that syncs second keeps its own text, and
  the other device's text is saved beside it as `name (other device).md`. A document that sync replaces
  keeps its earlier text in **History**.
- **Deleting:** a document you delete is deleted on your other devices too, unless one of them edited it
  since the last sync; then it comes back. If a browser clears its storage, its documents are downloaded
  again. They are never deleted from your other devices because of that.
- **Signing in again:** Google's sign-in for browser apps lasts about an hour. After that, sync pauses and
  asks you to sign in again. **More → Sync now** does it, and the window closes by itself.

## One-time setup: a Google client ID (about five minutes, free)

Google only lets an app use Drive once that app is registered. Registering is free and needs no billing.
You do this once, for the copy of the editor you use (for example the Vercel deployment). Every device
then uses the same registration.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and sign in with your Google
   account. Create a project, for example *Markdown editor*.
2. Open **APIs & Services → Library**, search for **Google Drive API** and press **Enable**.
3. Open **Google Auth Platform** (called **OAuth consent screen** in older versions of the console) and
   press **Get started**:
   - App name: anything, for example *Markdown editor*. Support email: yours.
   - Audience: **External**.
   - Contact email: yours. Accept the policy and press **Create**.
4. Under **Audience → Test users**, add the Google account you'll sync with. While the app stays in
   *Testing*, only test users can sign in. That's all you need for yourself.
5. Under **Clients**, press **Create client**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins:** the address of your editor, for example
     `https://professional-markdown-editor.vercel.app`.
   - **Authorized redirect URIs:** the same address followed by `/oauth.html`, for example
     `https://professional-markdown-editor.vercel.app/oauth.html`.
   - The editor shows both values, with Copy buttons, in **More → Sync across devices…**. Use exactly what
     it shows. To try it locally as well, also add `http://localhost:4318` and
     `http://localhost:4318/oauth.html`.
6. Press **Create** and copy the **Client ID**. It looks like
   `1234567890-abc123def456.apps.googleusercontent.com`. A client ID is not a secret. Don't use the
   *client secret*: the editor never needs it.

### Give the editor the client ID

Pick one of these:

- **Build it in (recommended):** set the environment variable `MDE_GOOGLE_CLIENT_ID` to the client ID
  where the editor is built, then deploy again. On Vercel, that's **Project → Settings → Environment
  Variables**, followed by a redeploy. Every device then has it, and the Sync dialog doesn't ask for it.
  Locally, run `MDE_GOOGLE_CLIENT_ID=… npm run build`.
- **Paste it:** open **More → Sync across devices…** and paste it into **Google OAuth client ID**. Do this
  on each device.

## Turn it on

On each device, open **More → Sync across devices…** and press **Sign in with Google**. Choose the same
Google account every time.

While the app is in *Testing*, Google first shows **"Google hasn't verified this app"**. That's expected
for an app you registered yourself: press **Continue**. Google can only verify apps that are published.

To stop syncing on a device, open **More → Sync settings… → Turn off sync**. The documents stay on that
device and in Drive.

## Questions

**Can I see the synced files in Google Drive?** Not on drive.google.com, because the app folder is hidden.
To remove them, open Drive's **Settings → Manage apps**, find your app, and choose **Delete hidden app
data**.

**Is my Google password or Drive visible to the editor?** No. Google handles the sign-in in its own window
and gives the editor a short-lived key. That key only opens the hidden app folder. It's stored in this
browser until it expires, about an hour later.

**Does it work offline?** Yes. Edits are kept in the library and sent the next time the editor is online
and signed in.

**Why not Dropbox or iCloud?** The browser library can only sync through a service with a browser API and
free accounts. Google Drive's app folder fits that, and it's private to the editor. Folder mode already
works with any sync app on your computer.
