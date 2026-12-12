#!/usr/bin/env bash
# Laplace — Phase 0: CachyOS / Arch Linux 開発環境セットアップ
#
# 使い方:  ./scripts/setup-cachyos.sh
# 何度実行しても安全（pacman --needed）。sudo を要求する。
set -euo pipefail

if ! command -v pacman >/dev/null 2>&1; then
  echo "error: pacman が見つかりません（CachyOS / Arch 専用スクリプト）" >&2
  exit 1
fi

# 1. Tauri v2 のシステム依存
SYSTEM_PKGS=(
  webkit2gtk-4.1
  base-devel
  curl
  wget
  file
  openssl
  appmenu-gtk-module
  libappindicator
  libayatana-appindicator
  librsvg
  xdotool
  patchelf
  gtk3
)

# 2. フロントエンドのツールチェーン
TOOL_PKGS=(nodejs pnpm)

# Rust: Arch の `rust` パッケージと `rustup` は競合する。
# 既に `rust` が入っていればそれを使う（rust-toolchain.toml は stable 指定なので問題ない）。
if pacman -Qq rust >/dev/null 2>&1; then
  echo "info: pacman の 'rust' パッケージを検出したため rustup は導入しません"
elif ! command -v rustup >/dev/null 2>&1; then
  TOOL_PKGS+=(rustup)
fi

# Tauri CLI: `cargo install tauri-cli` 済み（~/.cargo/bin）であればスキップ
if ! command -v cargo-tauri >/dev/null 2>&1; then
  TOOL_PKGS+=(cargo-tauri)
fi

echo "==> pacman -Syu --needed ${SYSTEM_PKGS[*]} ${TOOL_PKGS[*]}"
sudo pacman -Syu --needed "${SYSTEM_PKGS[@]}" "${TOOL_PKGS[@]}"

if command -v rustup >/dev/null 2>&1 && ! pacman -Qq rust >/dev/null 2>&1; then
  rustup default stable
  rustup component add rustfmt clippy
fi

echo
echo "==> 検証"
exec "$(dirname "$0")/check-env.sh"
