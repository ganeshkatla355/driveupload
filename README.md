# Shared Drive Upload (client-side only)

A minimal React + Vite app that uploads files from the browser **directly** to a
Google shared drive folder — no backend server. Authentication uses Google
Identity Services (OAuth popup); uploads go straight to the Drive REST API with
`supportsAllDrives=true`.

## How it works

1. User picks files and clicks **Upload**.
2. The app requests an OAuth access token via the Google Identity Services
   popup (scope `drive.file` — the app can only touch files it creates).
3. Each file is sent with a multipart `POST` to
   `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true`,
   with the shared drive folder as the parent.

The signed-in user must have **Contributor** (or higher) access to the target
folder — either as a shared drive member or via "anyone with the link can edit"
sharing on the folder.

## Google Cloud setup (one time)

1. Go to <https://console.cloud.google.com/> and create (or select) a project.
2. **Enable the Drive API**: APIs & Services → Library → search "Google Drive
   API" → Enable.
3. **Configure the OAuth consent screen**: APIs & Services → OAuth consent
   screen → User type **External** → fill in app name and your email.
   While the app is in *Testing* status, add the Google accounts that will use
   it under **Test users** (or click *Publish app* to allow any account).
4. **Create credentials**: APIs & Services → Credentials → Create Credentials →
   **OAuth client ID** → Application type **Web application**:
   - Authorized JavaScript origins: `http://localhost:5173`
     (add your production URL here later)
   - No redirect URI is needed (the token flow uses a popup).
   - Copy the generated **Client ID**.
5. **Get the folder ID**: open the target folder inside the shared drive in
   your browser; the URL looks like
   `https://drive.google.com/drive/folders/<FOLDER_ID>` — copy `<FOLDER_ID>`.

## Run it

```bash
cp .env.example .env   # then paste your Client ID and Folder ID into .env
npm install
npm run dev
```

Open <http://localhost:5173>, choose files, click **Upload**, and approve the
Google popup (first visit only — repeat visits are near-silent).

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Popup error `origin_mismatch` / `The given origin is not allowed` | `http://localhost:5173` is not listed under Authorized JavaScript origins, or the port differs. |
| `Access blocked: … has not completed the Google verification process` | Consent screen is in Testing and the signed-in account is not in Test users. |
| Upload fails with `File not found: <folder id>` (404) | Wrong folder ID, **or** the signed-in user has no access to that folder. Note: 404 (not 403) is what Drive returns when you lack permission. |
| Upload fails with 403 `insufficientFilePermissions` | User can see the folder but only has Viewer/Commenter access — they need Contributor. |
| Files land in "My Drive" instead of the shared drive | `supportsAllDrives=true` missing, or `parents` not set (both are already handled in `src/App.jsx`). |

## Limits & notes

- Multipart upload is limited to files up to **5 MB**. For larger files switch
  to the
  [resumable upload](https://developers.google.com/drive/api/guides/manage-uploads#resumable)
  endpoint (also CORS-enabled, so still fully client-side).
- Access tokens last ~1 hour; the app caches the token and silently refreshes
  it when needed.
- Truly anonymous uploads (visitor has no Google account) are **not possible**
  client-side — that requires a small server-side piece such as a Google Apps
  Script web app.
