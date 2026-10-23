# VToPCC Desktop v2

A lightweight desktop app for the VIT College portal, rebuilt with **Tauri + Rust**.

> ⚠️ Unofficial student project. Not affiliated with VIT.

## Why Tauri vs Electron

| | Electron (v1) | Tauri (v2) |
|---|---|---|
| Binary size | ~150 MB | ~4–8 MB |
| RAM at idle | ~200–400 MB | ~30–60 MB |
| WebView | Bundled Chromium | Native WebView2 (already on Win10/11) |
| Startup | ~3–5 s | ~0.5–1 s |

## Features

- **Auto-login** — credentials saved once in Windows Credential Manager (DPAPI), never stored in plaintext
- **Smart CAPTCHA handling** — reloads the login page up to 3× (VIT often drops CAPTCHA on reload); if CAPTCHA persists shows a minimal overlay
- **Session error fix** — on startup only session cookies are cleared (not the HTTP cache), fixing the stale-session JS error while keeping fast page loads
- **Stays logged in** — no automatic sign-out; session persists across app restarts
- **Login once** — after the first manual login your credentials are encrypted and reused forever

## Development

```
# Prerequisites: Rust stable, Node 18+, WebView2 (pre-installed on Win10/11)
npm install
npm run dev        # launches dev build with hot-reload
npm run build      # produces installer in src-tauri/target/release/bundle/
```

## How auto-login works

1. App opens the VIT portal home page
2. Clicks the **Student** button automatically
3. On the login page: fills username + password from Windows Credential Manager
4. If no CAPTCHA → auto-submits
5. If CAPTCHA present → reloads up to 3×; if still present shows a small input overlay
6. After successful first manual login → credentials are encrypted and saved for all future launches
7. Sign-out button → clears saved credentials from Credential Manager

## Security

- Credentials stored via `keyring` crate → Windows Credential Manager (DPAPI encryption)
- No data sent anywhere other than `vtopcc.vit.ac.in`
- Tauri's IPC is sandboxed; the web content cannot access the filesystem
