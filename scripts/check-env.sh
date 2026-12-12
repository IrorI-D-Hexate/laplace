#!/usr/bin/env bash
# Laplace — Phase 0: 開発環境の検証（root 不要・読み取りのみ）
#
# 使い方:  ./scripts/check-env.sh
# 全項目 OK なら exit 0、不足があれば exit 1。
set -uo pipefail

fail=0
ok()   { printf '  \e[32mOK\e[0m    %-28s %s\n' "$1" "$2"; }
ng()   { printf '  \e[31mMISS\e[0m  %-28s %s\n' "$1" "$2"; fail=1; }
warn() { printf '  \e[33mWARN\e[0m  %-28s %s\n' "$1" "$2"; }

echo "[pkg-config ライブラリ]"
for m in webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0 gtk+-3.0 librsvg-2.0 openssl; do
  if v=$(pkg-config --modversion "$m" 2>/dev/null); then ok "$m" "$v"; else ng "$m" "(webkit2gtk-4.1 / gtk3 / librsvg / openssl)"; fi
done
if v=$(pkg-config --modversion ayatana-appindicator3-0.1 2>/dev/null); then
  ok "ayatana-appindicator3-0.1" "$v"
elif v=$(pkg-config --modversion appindicator3-0.1 2>/dev/null); then
  ok "appindicator3-0.1" "$v"
else
  ng "appindicator" "(libayatana-appindicator または libappindicator)"
fi

echo "[コマンド]"
for c in cc make pkg-config curl wget file patchelf xdotool; do
  if p=$(command -v "$c"); then ok "$c" "$p"; else ng "$c" ""; fi
done

echo "[ツールチェーン]"
if v=$(rustc --version 2>/dev/null); then ok rustc "$v"; else ng rustc "(rust または rustup)"; fi
if v=$(cargo --version 2>/dev/null); then ok cargo "$v"; else ng cargo ""; fi
for c in rustfmt cargo-clippy; do
  if command -v "$c" >/dev/null 2>&1; then ok "$c" "$(command -v "$c")"; else ng "$c" "(rust-toolchain.toml の components)"; fi
done
if v=$(node --version 2>/dev/null); then
  major=${v#v}; major=${major%%.*}
  if (( major >= 20 )); then ok node "$v"; else ng node "$v (>= 20 が必要)"; fi
else
  ng node "(nodejs)"
fi
if v=$(pnpm --version 2>/dev/null); then ok pnpm "$v"; else ng pnpm "(pnpm)"; fi
if v=$(cargo tauri --version 2>/dev/null); then
  case "$v" in
    *" 2."*) ok "cargo tauri" "$v" ;;
    *)       ng "cargo tauri" "$v (Tauri v2 CLI が必要)" ;;
  esac
else
  ng "cargo tauri" "(cargo-tauri または ui/ で pnpm add -D @tauri-apps/cli)"
fi

echo "[セッション]"
if [[ -n "${WAYLAND_DISPLAY:-}" ]]; then
  ok "display" "Wayland ($WAYLAND_DISPLAY)"
  if command -v nvidia-smi >/dev/null 2>&1; then
    warn "NVIDIA + Wayland" "白画面時は WEBKIT_DISABLE_DMABUF_RENDERER=1 を設定"
  fi
elif [[ -n "${DISPLAY:-}" ]]; then
  ok "display" "X11 ($DISPLAY)"
else
  warn "display" "DISPLAY / WAYLAND_DISPLAY 未設定（GUI 起動不可）"
fi

echo
if (( fail )); then
  echo "不足があります。./scripts/setup-cachyos.sh を実行してください。"
  exit 1
fi
echo "Phase 0 の環境要件をすべて満たしています。"
