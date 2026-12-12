<div align="center">
  <img src="assets/doc/icon.png" alt="Laplace Icon" width="128" height="128">

  # Laplace

  **A fast, flexible, and extensible file explorer for Linux, macOS, and Windows**

  Built with Rust 🦀 and Tauri v2

  [![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
  [![Rust](https://img.shields.io/badge/rust-stable-orange.svg)](https://www.rust-lang.org)
  [![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](#supported-platforms)
  [![Tauri](https://img.shields.io/badge/Tauri-v2-24c8db.svg)](https://v2.tauri.app)

  <img src="assets/doc/screen-shot.jpeg" alt="Laplace Screenshot" width="800">

  ---

  A modern file explorer combining everyday usability with power-user functionality through a seamless, high-performance interface.

</div>

## Supported platforms

| Platform | Status | Notes |
| --- | --- | --- |
| Linux (Wayland / X11) | Supported | Uses the system WebKitGTK 4.1 |
| macOS | Supported | Overlay title bar with traffic lights |
| Windows (10 / 11) | Supported | Uses WebView2 (NSIS `.exe` and `.msi` installers) |

## Installation

### Arch Linux / CachyOS (AUR)

```bash
paru -S laplace
# or
yay -S laplace
```

To build and install the AUR package directly from a local checkout:

```bash
./scripts/setup-cachyos.sh   # first time only
pnpm --dir ui install --frozen-lockfile
cargo tauri build -b pacman
(cd target/release/bundle/pacman && makepkg -si)
```

### Windows / macOS / Debian / Ubuntu / Fedora

Download the installer for your platform (`.exe` / `.msi` on Windows, `.dmg` on macOS, or `.deb` / `.rpm` / `.AppImage` on Linux) from [GitHub Releases](https://github.com/IrorI-D-Hexate/laplace/releases), or build it from source with `cargo tauri build` (see [Build and run](#build-and-run)).

### Set as default file manager (Linux, optional)

```bash
xdg-mime default laplace.desktop inode/directory
```

## Features

- Three resizable panes: sidebar, file list, preview
- Virtualized list and grid views that stay smooth with tens of thousands of files
- Sortable, resizable columns; folders always first; stable order for `Makefile` / `makefile`
- Sidebar with XDG user folders (localized names such as `~/ダウンロード` work), favorites, recent folders and mounted volumes
- Safe previews for text and images; FIFOs, devices, `/proc` and `/sys` are never read
- Folder filter with Unicode NFC normalization (NFD names created on macOS match)
- Automatic refresh of the open folder (non-recursive inotify watch)
- Trash: move to trash, then restore or delete permanently (FreeDesktop trash on Linux)
- Non-UTF-8 file names on Linux are listed and opened correctly
- Light and dark themes following the OS

### Keyboard shortcuts

| Action | Linux / Windows | macOS |
| --- | --- | --- |
| Back / Forward | `Alt+Left` / `Alt+Right` | `⌘[` / `⌘]` |
| Parent folder | `Alt+Up`, `Backspace` | `⌘↑` |
| Open | `Enter` | `Enter`, `⌘↓` |
| Show hidden files | `Ctrl+H` | `⌘⇧.` |
| Filter this folder | `Ctrl+F` | `⌘F` |
| Reload | `F5`, `Ctrl+R` | `⌘R` |
| Move to Trash | `Delete` | `⌘⌫` |
| Select all | `Ctrl+A` | `⌘A` |
| List / Grid view | `Ctrl+1` / `Ctrl+2` | `⌘1` / `⌘2` |

## Development

### Repository layout

```text
crates/laplace-core/   UI-independent core (listing, preview, places, watcher, trash)
src-tauri/             Tauri v2 host (package `laplace`: IPC commands, window config)
ui/                    Frontend (package `laplace-ui`: React + TypeScript + Vite + Tailwind CSS)
```

### Prerequisites

- Rust (stable, pinned via `rust-toolchain.toml`)
- Node.js and pnpm
- Tauri CLI v2: `cargo install tauri-cli --version "^2"`, or use the copy in `ui/` through `pnpm tauri` after `pnpm --dir ui install`
- Linux system libraries:
  - Arch / CachyOS: `./scripts/setup-cachyos.sh` (installs the packages; check with `./scripts/check-env.sh`)
  - Debian / Ubuntu: `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: Microsoft C++ Build Tools (Desktop development with C++) and WebView2 (preinstalled on Windows 10/11)

### Build and run

Run these from the repository root (or from `src-tauri/`):

```bash
pnpm --dir ui install    # frontend dependencies
cargo tauri dev          # run with hot reload
cargo tauri build        # release bundles: .deb/.rpm/.AppImage (Linux), .app/.dmg (macOS), .exe/.msi (Windows)
```

To open a specific folder: `laplace /path/to/folder`.

### Checks

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck
```

### Troubleshooting (Linux)

- **White or black window on Wayland with NVIDIA**: Laplace sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` automatically when it detects this combination. Start with `--disable-gpu` or `LAPLACE_DISABLE_GPU=1` to apply all GPU workarounds, or set `LAPLACE_DISABLE_GPU=0` to turn the automatic setting off.
- **"Automatic refresh is off"**: the inotify watch limit was reached. Raise it (for example `sudo sysctl fs.inotify.max_user_watches=524288`) or press `F5` to reload.
- **Logs**: `RUST_LOG=laplace_lib=debug,laplace_core=debug laplace`

### Publishing to AUR (Maintainers)

AUR packaging files live in `packaging/aur/laplace/` (`PKGBUILD`, `.SRCINFO`, `.gitignore`).

- **Automatic**: When a GitHub Release (`v*`) is published, `.github/workflows/aur.yml` updates `PKGBUILD` and `.SRCINFO` with the release tarball's SHA-256 and pushes to `ssh://aur@aur.archlinux.org/laplace.git` if the `AUR_SSH_PRIVATE_KEY` repository secret is configured (optional secrets: `AUR_USERNAME`, `AUR_EMAIL`).
- **Manual**: After pushing a tag such as `v0.1.0`, run `./scripts/update-aur.sh 0.1.0 --push`.

## Planned Features

### Navigation & UI
- Tabs and split view for parallel directories
- Inline preview for images, PDFs, text, and Markdown
- Command palette for quick action search (VS Code-style)
- File icons and custom emoji labels

### File Operations
- In-place editing for `.txt` and `.md`
- Bulk rename with regex and metadata rules
- Advanced drag-and-drop (S3 upload, Git staging)
- Clipboard history for multiple copied items

### Search & Indexing
- Fast full-text search with Tantivy + ripgrep (fuzzy supported)
- Smart folders filtered by tags, type, or date
- Search inside previews (PDF, Markdown, code)
- File ranking by open frequency, recency, and relevance etc.

### Terminal Integration
- Built-in PTY linked to current directory
- Drag-to-escape paste for file paths
- Task runner for one-click command execution

### Git Integration
- Sidebar for status and branches
- Diff preview and blame view
- Merge-conflict resolution UI

### S3-Compatible Storage
- MinIO, Wasabi, and Cloudflare R2 support
- Transfer queue and parallel uploads
- Metadata editing and presigned URLs
- Offline cache and sync recovery

### Automation & Extensions
- Plugin system for custom UI or features
- Folder-watch actions (auto-tag, auto-transfer)
- CLI / HTTP API for external control
- Remote browsing via SSH

## Contributing

Contributions are welcome! Please feel free to submit a pull request.

### Code Style

- Rust (stable; toolchain pinned via rust-toolchain.toml): Follow standard conventions


## Links

- **Repository**: https://github.com/IrorI-D-Hexate/laplace
- **Issues**: https://github.com/IrorI-D-Hexate/laplace/issues
- **Upstream**: Laplace is derived from [nohrs](https://github.com/noh-rs/nohrs) (MIT)
