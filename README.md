<div align="center">
  <img src="assets/doc/icon.png" alt="Laplace Icon" width="128" height="128">

  # Laplace

  **A modern, fast, lightweight cross-platform file explorer for Linux, macOS, and Windows**

  Built with Rust and Tauri v2

  [![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
  [![Rust](https://img.shields.io/badge/rust-stable-orange.svg)](https://www.rust-lang.org)
  [![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](#supported-platforms)
  [![Tauri](https://img.shields.io/badge/Tauri-v2-24c8db.svg)](https://v2.tauri.app)

  English · [日本語](docs/README.ja.md)

  <img src="assets/doc/screenshot.png" alt="Laplace Screenshot" width="880">

  ---

  Everyday file management with low overhead, safe reversible operations, and a quiet, high-density interface designed around the **Precision Observatory** OKLCH token system.

</div>

## Supported platforms

| Platform | Status | Notes |
| --- | --- | --- |
| Linux (Wayland / X11) | Supported | Native window chrome using system WebKitGTK 4.1 (`.deb`, `.rpm`, `.AppImage`, AUR `pacman`) |
| macOS | Supported | `Overlay` titlebar with native traffic lights and top drag strip (`.app`, `.dmg`) |
| Windows (10 / 11) | Supported | Native window chrome using WebView2 (NSIS `.exe` and `.msi` installers) |

## Installation

### Arch Linux / CachyOS (AUR)

```bash
paru -S laplace
# or
yay -S laplace
```

To build and install the `pacman` package directly from a local checkout:

```bash
./scripts/setup-cachyos.sh   # first time only
pnpm --dir ui install --frozen-lockfile
cargo tauri build -b pacman
(cd target/release/bundle/pacman && makepkg -si)
```

### Windows / macOS / Debian / Ubuntu / Fedora

Download the installer for your platform (`.exe` / `.msi` on Windows, `.dmg` on macOS, or `.deb` / `.rpm` / `.AppImage` on Linux) from [GitHub Releases](https://github.com/IrorI-D-Hexate/laplace/releases), or build from source with `cargo tauri build` (see [Build and run](#build-and-run)).

### Set as default file manager (Linux, optional)

```bash
xdg-mime default laplace.desktop inode/directory
```

## Features

### Precision Observatory UI & 3-pane workspace
- **3-layer OKLCH design system**: Strict separation of `Token`, `Primitive`, and `Feature` layers ([`DESIGN.md`](DESIGN.md)) with quiet chrome, 1px hairlines, copper-amber active indicators, and OS-following Light and Dark themes.
- **Resizable 3-pane layout**: `Sidebar`, central `Listing`, and right `PreviewPane` inspector framed by a 48px `WorkspaceRail`, inset capsule `PathBar`, and 26px `TelemetryBar`.
- **Virtualized List and Grid views**: Smooth scrolling across tens of thousands of entries with sortable, resizable columns, directories always listed first, `tabular-nums` alignment, and deterministic ordering for case pairs such as `Makefile` and `makefile`.
- **Safe inspector previews**: Line-numbered monospace `CodeViewer` for text and source files, 16px checkerboard image preview with MIME and byte-size badges, and two-column `PropertyList` metadata.

### Everyday file operations (`v0.3.0`)
- **Create & inline rename**: Create folders (`Ctrl+Shift+N` / `⌘⇧N`) and files with collision-free initial names; inline rename (`F2`) with extension-aware stem selection (preserving full selection on leading-dot dotfiles like `.bashrc` and directories) and case-only rename support across Linux, macOS, and Windows.
- **Clipboard & context menus**: Copy, Cut, and Paste (`Ctrl+C` / `Ctrl+X` / `Ctrl+V` or `⌘C` / `⌘X` / `⌘V`) with cut-row dimming (`opacity-50`) and automatic coexistence with native text selection copy in `PreviewPane`; right-click context menus on items and folder background (`Paste into folder`, `Copy path`, hidden-file toggle, reload).
- **Pointer-event Drag & Drop**: Built on pointer events rather than HTML5 Drag and Drop for reliable Linux Wayland / WebKitGTK operation. Drag onto folder rows or tiles, `Sidebar` places/favorites/recents/devices, or `PathBar` breadcrumb segments — **Move** by default, hold `Ctrl` (Linux / Windows) or `⌥` (macOS) to **Copy** — plus external OS file drops (`DropOverlay`).
- **Safe transfer engine & conflict resolution**: Interactive `Overwrite`, `Skip`, and `Keep both` automatic numbering (`notes (1).txt`, `.config (1).toml`). **`Overwrite` moves replaced items to the OS Trash first** so nothing is silently destroyed. Includes file-ID self-containment loop guards, symlink preservation without cycle expansion, cross-device 256 KB streaming fallback, and live progress with instant `Cancel` in `TelemetryBar`.
- **Reversible operation journal & GUI Undo**: Toolbar `Undo` button and `Ctrl+Z` / `⌘Z` safely roll back create, rename, copy, move, trash-backed overwrite, and move-to-trash actions.

### Places, Trash & filesystem safety
- **Places & Trash**: Localized XDG user directories (such as `~/ダウンロード`), Favorites, Recent folders, Mounted Volumes, and an integrated Trash view with restore and modal-confirmed permanent delete (FreeDesktop Trash on Linux).
- **Unicode-aware filtering & live watch**: In-folder filter (`Ctrl+F` / `⌘F`) normalized to Unicode NFC (matching macOS NFD filenames) and non-recursive directory watching that ignores access-only events.
- **Special-node & path safety**: Never auto-reads `/proc`, `/sys`, `/dev`, FIFOs, device nodes, or sockets; round-trips arbitrary non-UTF-8 byte paths on Linux and Windows paths losslessly via `PathRef`.

### Keyboard shortcuts

| Action | Linux / Windows | macOS |
| --- | --- | --- |
| Back / Forward | `Alt+Left` / `Alt+Right` | `⌘[` / `⌘]`, `⌘←` / `⌘→` |
| Parent folder | `Alt+Up`, `Backspace` | `⌘↑` |
| Open | `Enter` | `Enter`, `⌘↓` |
| New folder | `Ctrl+Shift+N` | `⌘⇧N` |
| Rename | `F2` | `F2` |
| Copy / Cut / Paste | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | `⌘C` / `⌘X` / `⌘V` |
| Undo | `Ctrl+Z` | `⌘Z` |
| Move to Trash | `Delete` | `⌘⌫` |
| Select all | `Ctrl+A` | `⌘A` |
| Show hidden files | `Ctrl+H` | `⌘⇧.` |
| Filter this folder | `Ctrl+F` | `⌘F` |
| List / Grid view | `Ctrl+1` / `Ctrl+2` | `⌘1` / `⌘2` |
| Reload | `F5`, `Ctrl+R` | `⌘R` |
| Drag modifier to Copy | `Ctrl` + Drag | `⌥` + Drag |

## Roadmap to `v1.0.0`

| Milestone | Scope |
| --- | --- |
| `v0.2.9` (Shipped) | "Orbital Lens" icon & 3-layer OKLCH **Precision Observatory** UI architecture |
| `v0.3.0` (Current) | Everyday file operations, conflict resolution, pointer Drag & Drop, context menus & reversible Undo journal |
| `v0.4.0` | Top-right `AccountHub` & `Settings` workspace (`settings.json` atomic persistence, theme/density/keymap editor, workspace rail customization, OS Keychain via `keyring`, persistent `journal.jsonl`) |
| `v0.5.0` | `Search` & AI Context (streaming filename & full-text regex search via pure-Rust `ripgrep` crates, token-budgeted smart directory tree & pure-Rust symbol outline extraction) |
| `v0.6.0`–`v0.7.0` | `Git` integration (repository tracking, commit history lane graph & unified diff inspector, GUI Stage / Commit / Branch / Push / Pull) |
| `v0.7.5`–`v0.7.6` | `AI Agent` MCP / CLI & Observatory GUI (`laplace-mcp` with canonicalized Allowed Roots RO/RW boundary enforcement, protected secret globs, `dry_run` batch operations, GUI approval queue for destructive/bulk actions, live activity feed & one-click journal Undo) |
| `v0.8.0`–`v0.9.0` | `S3`-compatible cloud storage (AWS S3, Cloudflare R2, MinIO, and Wasabi profiles via OS Keychain, bucket browser & HTTP `Range` previews, streaming upload/download transfer queue & presigned URLs) |
| `v1.0.0` | Cross-workspace shortcuts, large-repository/directory hardening & complete integrated release |

## Development

### Repository layout

```text
crates/laplace-core/   UI-independent Rust core (listing, preview, file ops, journal, places, watcher, trash)
src-tauri/             Tauri v2 host (package `laplace`: IPC commands, transfer registry, window config)
ui/                    Frontend (`laplace-ui`: React 19 + TypeScript + Vite + Tailwind CSS v4, 3-layer Token/Primitive/Feature architecture)
```

See [`DESIGN.md`](DESIGN.md) for the 3-layer UI architecture and semantic token rules.

### Prerequisites

- Rust (stable, pinned via `rust-toolchain.toml`)
- Node.js and pnpm
- Tauri CLI v2: `cargo install tauri-cli --version "^2"`, or run through `pnpm --dir ui tauri` after `pnpm --dir ui install`
- Linux system libraries:
  - Arch / CachyOS: `./scripts/setup-cachyos.sh` (check environment with `./scripts/check-env.sh`)
  - Debian / Ubuntu: `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- macOS: Xcode Command Line Tools (`xcode-select --install`)
- Windows: Microsoft C++ Build Tools (Desktop development with C++) and WebView2 (preinstalled on Windows 10/11)

### Build and run

Run from the repository root:

```bash
pnpm --dir ui install    # install frontend dependencies
cargo tauri dev          # run in development mode with hot reload
cargo tauri build        # build release bundles: .deb/.rpm/.AppImage (Linux), .app/.dmg (macOS), .exe/.msi (Windows)
```

To open a specific directory on launch: `laplace /path/to/folder`.

### Checks

Build the frontend first (`src-tauri` embeds `ui/dist` at compile time):

```bash
pnpm --dir ui build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### Troubleshooting (Linux)

- **White or black window on Wayland with NVIDIA**: Laplace sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` automatically when it detects this combination. Launch with `--disable-gpu` or `LAPLACE_DISABLE_GPU=1` to apply all GPU workarounds, or set `LAPLACE_DISABLE_GPU=0` to disable automatic detection.
- **"Automatic refresh is off"**: The inotify watch limit was reached. Raise it (for example `sudo sysctl fs.inotify.max_user_watches=524288`) or press `F5` to reload manually.
- **Debug logs**: `RUST_LOG=laplace_lib=debug,laplace_core=debug laplace`

### Publishing to AUR (Maintainers)

AUR packaging files live in `packaging/aur/laplace/` (`PKGBUILD`, `.SRCINFO`, `.gitignore`).

- **Automatic**: Publishing a GitHub Release (`v*`) triggers `.github/workflows/aur.yml`, which computes the release tarball SHA-256, updates `PKGBUILD` and `.SRCINFO`, and pushes to `ssh://aur@aur.archlinux.org/laplace.git` when the `AUR_SSH_PRIVATE_KEY` repository secret is configured (optional secrets: `AUR_USERNAME`, `AUR_EMAIL`).
- **Manual**: After pushing a release tag such as `v0.3.0`, run `./scripts/update-aur.sh 0.3.0 --push`.

## Contributing

Contributions are welcome. Please run the checks under [Checks](#checks) and ensure UI changes follow [`DESIGN.md`](DESIGN.md) before opening a pull request.

## License & Links

- **License**: [MIT](LICENSE)
- **Repository**: https://github.com/IrorI-D-Hexate/laplace
- **Issues**: https://github.com/IrorI-D-Hexate/laplace/issues
- **Upstream**: Laplace is derived from [nohrs](https://github.com/noh-rs/nohrs) (MIT).
