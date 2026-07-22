import { useEffect, useRef, useState } from 'react'

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID
const FOLDER_ID = import.meta.env.VITE_DRIVE_FOLDER_ID
// drive.file = only files this app creates. Narrow scope, friendly consent screen,
// and exempt from Google's restricted-scope verification.
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

const UPLOAD_URL =
  'https://www.googleapis.com/upload/drive/v3/files' +
  '?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink'

function uploadToDrive(file, accessToken, onProgress) {
  return new Promise((resolve, reject) => {
    const metadata = {
      name: file.name,
      mimeType: file.type || 'application/octet-stream',
      parents: [FOLDER_ID],
    }
    const form = new FormData()
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.append('file', file)

    const xhr = new XMLHttpRequest()
    xhr.open('POST', UPLOAD_URL)
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(JSON.parse(xhr.responseText))
      } else {
        let message = `Upload failed (HTTP ${xhr.status})`
        try {
          message = JSON.parse(xhr.responseText).error.message || message
        } catch {
          // response was not JSON, keep the generic message
        }
        reject(new Error(message))
      }
    }
    xhr.onerror = () => reject(new Error('Network error during upload'))
    xhr.send(form)
  })
}

export default function App() {
  const [gisReady, setGisReady] = useState(false)
  const [items, setItems] = useState([]) // { id, file, status, progress, link, error }
  const [uploading, setUploading] = useState(false)
  const [authError, setAuthError] = useState(null)
  const tokenRef = useRef({ accessToken: null, expiresAt: 0 })
  const tokenClientRef = useRef(null)
  const nextId = useRef(1)

  useEffect(() => {
    // The GIS script in index.html loads async; poll until it is available.
    if (window.google?.accounts?.oauth2) {
      setGisReady(true)
      return
    }
    const timer = setInterval(() => {
      if (window.google?.accounts?.oauth2) {
        clearInterval(timer)
        setGisReady(true)
      }
    }, 100)
    return () => clearInterval(timer)
  }, [])

  function getAccessToken() {
    const { accessToken, expiresAt } = tokenRef.current
    // Reuse the cached token unless it expires within the next minute.
    if (accessToken && Date.now() < expiresAt - 60_000) {
      return Promise.resolve(accessToken)
    }
    return new Promise((resolve, reject) => {
      if (!tokenClientRef.current) {
        tokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID,
          scope: SCOPE,
          callback: () => {},
        })
      }
      const client = tokenClientRef.current
      client.callback = (response) => {
        if (response.error) {
          reject(new Error(response.error_description || response.error))
          return
        }
        tokenRef.current = {
          accessToken: response.access_token,
          expiresAt: Date.now() + Number(response.expires_in) * 1000,
        }
        resolve(response.access_token)
      }
      client.error_callback = (err) =>
        reject(new Error(err?.message || 'Sign-in was cancelled'))
      // prompt: '' -> Google shows the account chooser / consent only when it
      // has to (first visit). Repeat visitors get the token near-silently.
      client.requestAccessToken({ prompt: '' })
    })
  }

  function onPickFiles(e) {
    const picked = Array.from(e.target.files).map((file) => ({
      id: nextId.current++,
      file,
      status: 'pending',
      progress: 0,
      link: null,
      error: null,
    }))
    setItems((prev) => [...prev, ...picked])
    e.target.value = '' // allow re-picking the same file
  }

  function patchItem(id, patch) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }

  async function onUpload() {
    setAuthError(null)
    setUploading(true)
    try {
      let token = await getAccessToken()
      for (const item of items.filter((it) => it.status === 'pending' || it.status === 'error')) {
        patchItem(item.id, { status: 'uploading', progress: 0, error: null })
        try {
          const result = await uploadToDrive(item.file, token, (pct) =>
            patchItem(item.id, { progress: pct }),
          )
          patchItem(item.id, { status: 'done', progress: 100, link: result.webViewLink })
        } catch (err) {
          if (/HTTP 401/.test(err.message)) {
            // Token expired mid-batch: force a fresh one and retry this file once.
            tokenRef.current = { accessToken: null, expiresAt: 0 }
            token = await getAccessToken()
            try {
              const result = await uploadToDrive(item.file, token, (pct) =>
                patchItem(item.id, { progress: pct }),
              )
              patchItem(item.id, { status: 'done', progress: 100, link: result.webViewLink })
              continue
            } catch (retryErr) {
              patchItem(item.id, { status: 'error', error: retryErr.message })
              continue
            }
          }
          patchItem(item.id, { status: 'error', error: err.message })
        }
      }
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setUploading(false)
    }
  }

  const configMissing = !CLIENT_ID || !FOLDER_ID
  const pendingCount = items.filter((it) => it.status === 'pending' || it.status === 'error').length

  return (
    <main className="app">
      <h1>Upload to Google Shared Drive</h1>
      <p className="subtitle">
        Client-side only — files go straight from your browser to the Drive API.
      </p>

      {configMissing && (
        <div className="banner error">
          Missing config: copy <code>.env.example</code> to <code>.env</code> and set{' '}
          <code>VITE_GOOGLE_CLIENT_ID</code> and <code>VITE_DRIVE_FOLDER_ID</code>, then restart{' '}
          <code>npm run dev</code>.
        </div>
      )}

      {authError && <div className="banner error">{authError}</div>}

      <div className="controls">
        <label className={`pick-btn ${configMissing ? 'disabled' : ''}`}>
          Choose files
          <input type="file" multiple onChange={onPickFiles} disabled={configMissing} hidden />
        </label>
        <button
          className="upload-btn"
          onClick={onUpload}
          disabled={configMissing || !gisReady || uploading || pendingCount === 0}
        >
          {uploading
            ? 'Uploading…'
            : gisReady
              ? `Upload ${pendingCount > 0 ? `(${pendingCount})` : ''}`
              : 'Loading Google Sign-In…'}
        </button>
      </div>

      <ul className="file-list">
        {items.map((it) => (
          <li key={it.id} className={`file-item ${it.status}`}>
            <div className="file-row">
              <span className="file-name" title={it.file.name}>
                {it.file.name}
              </span>
              <span className="file-size">{(it.file.size / 1024).toFixed(1)} KB</span>
              <span className="file-status">
                {it.status === 'done' && it.link && (
                  <a href={it.link} target="_blank" rel="noreferrer">
                    View in Drive ↗
                  </a>
                )}
                {it.status === 'done' && !it.link && '✓ Uploaded'}
                {it.status === 'uploading' && `${it.progress}%`}
                {it.status === 'pending' && 'Ready'}
                {it.status === 'error' && '✗ Failed'}
              </span>
            </div>
            {it.status === 'uploading' && (
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${it.progress}%` }} />
              </div>
            )}
            {it.error && <div className="file-error">{it.error}</div>}
          </li>
        ))}
      </ul>
    </main>
  )
}
