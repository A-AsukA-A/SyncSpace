# SyncSpace.app (Native macOS Companion)

Lightweight, zero-bloat native macOS desktop & menu-bar companion app for **SyncSpace**, compiled directly with `/usr/bin/swiftc` (AppKit + WebKit — no Electron, no Rust/Cargo).

## Features

- **Menu Bar Always-Ready Plugin (`NSStatusItem`)**: Lives quietly in the macOS menu bar with quick controls:
  - `打开 / 隐藏画板`
  - `置顶悬浮模式` (toggles `window.level` between `.normal` and `.floating`)
  - `重载画板`
  - `在浏览器中打开 (127.0.0.1:4321)`
  - `退出 SyncSpace`
- **Native Apple Window (`NSWindow` + `WKWebView`)**:
  - Seamless `#FFFFFF` canvas window (`fullSizeContentView`, transparent titlebar, hidden title, soft shadow, frame persistence, default `1280×820` centered).
  - Native trackpad pinch-to-zoom forwarding without WebKit double-scaling (`allowsMagnification = false`).
  - Complete macOS `Edit` menu wired to First Responder so `Cmd+C/V/X/A/Z/Shift+Z` and clipboard image paste work natively inside `WKWebView`, plus native `NSOpenPanel` file upload support.
  - External `http`/`https` links automatically open in the default macOS browser.
- **Auto-Daemon Lifecycle**:
  - Connects to an existing `http://127.0.0.1:4321` daemon if already running (and leaves it running on quit).
  - Otherwise automatically launches `node <repo>/packages/server/dist/cli.js --port 4321`, waits for `/api/health`, fades in smoothly, and cleanly shuts down the spawned daemon on quit.

## Build & Run

```bash
bash packages/macos-app/build.sh
open packages/macos-app/dist/SyncSpace.app
```

Optional environment overrides:
- `SYNCSPACE_PORT` — daemon port (default: `4321`)
- `SYNCSPACE_ROOT` — repository root containing `packages/server/dist/cli.js`
- `SYNCSPACE_NODE` — explicit `node` executable path
