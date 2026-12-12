#!/usr/bin/env bash
# Laplace — AUR パッケージ (packaging/aur/laplace) の更新・公開スクリプト
#
# 使い方:
#   ./scripts/update-aur.sh <version> [--pkgrel N] [--push]
#
# 例:
#   ./scripts/update-aur.sh 0.1.0          # GitHub の v0.1.0 タグから SHA-256 を取得し PKGBUILD / .SRCINFO を更新
#   ./scripts/update-aur.sh 0.1.0 --push   # 更新した内容を ssh://aur@aur.archlinux.org/laplace.git へ push
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <version> [--pkgrel N] [--push]" >&2
  exit 1
fi

RAW_VER="$1"
shift
PKGVER="${RAW_VER#v}"
PKGREL="1"
DO_PUSH=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --pkgrel)
      PKGREL="${2:?--pkgrel requires a number}"
      shift 2
      ;;
    --push)
      DO_PUSH=1
      shift
      ;;
    *)
      echo "error: unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! "$PKGVER" =~ ^[0-9]+\.[0-9]+\.[0-9]+([._a-zA-Z0-9]+)?$ ]]; then
  echo "error: invalid pkgver '$PKGVER' (Arch pkgver cannot contain hyphens)" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AUR_DIR="${REPO_ROOT}/packaging/aur/laplace"
PKGBUILD_PATH="${AUR_DIR}/PKGBUILD"
TARBALL_URL="https://github.com/IrorI-D-Hexate/laplace/archive/refs/tags/v${PKGVER}.tar.gz"

if ! command -v makepkg >/dev/null 2>&1; then
  echo "error: makepkg is required to regenerate .SRCINFO" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

TARBALL="${TMP_DIR}/laplace-${PKGVER}.tar.gz"
echo "==> Fetching ${TARBALL_URL}"
curl -fsSL --retry 3 -o "$TARBALL" "$TARBALL_URL"
gzip -t "$TARBALL"

SHA256="$(sha256sum "$TARBALL" | awk '{print $1}')"
echo "==> SHA-256: ${SHA256}"

sed -i \
  -e "s/^pkgver=.*/pkgver=${PKGVER}/" \
  -e "s/^pkgrel=.*/pkgrel=${PKGREL}/" \
  -e "s/^sha256sums=.*/sha256sums=('${SHA256}')/" \
  "$PKGBUILD_PATH"

(
  cd "$AUR_DIR"
  makepkg --printsrcinfo > .SRCINFO
)
echo "==> Updated ${AUR_DIR}/PKGBUILD and .SRCINFO (v${PKGVER}-${PKGREL})"

if (( DO_PUSH )); then
  AUR_REMOTE="${AUR_REMOTE:-ssh://aur@aur.archlinux.org/laplace.git}"
  CLONE_DIR="${TMP_DIR}/aur-repo"
  echo "==> Cloning ${AUR_REMOTE}"
  git clone "$AUR_REMOTE" "$CLONE_DIR"
  # AUR requires the default branch to be named `master`.
  if ! git -C "$CLONE_DIR" rev-parse --verify HEAD >/dev/null 2>&1; then
    git -C "$CLONE_DIR" checkout -B master
  fi

  cp -a "${AUR_DIR}/PKGBUILD" "${AUR_DIR}/.SRCINFO" "${AUR_DIR}/.gitignore" "$CLONE_DIR/"

  if [[ -z "$(git -C "$CLONE_DIR" status --porcelain)" ]]; then
    echo "==> AUR repository is already up to date."
    exit 0
  fi

  git -C "$CLONE_DIR" add PKGBUILD .SRCINFO .gitignore
  git -C "$CLONE_DIR" commit -m "Update laplace to ${PKGVER}-${PKGREL}"
  git -C "$CLONE_DIR" push -u origin master
  echo "==> Pushed laplace ${PKGVER}-${PKGREL} to AUR"
fi
