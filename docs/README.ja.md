<div align="center">
  <img src="../assets/doc/icon.png" alt="Laplace アイコン" width="128" height="128">

  # Laplace

  **Linux・macOS・Windows 向けのモダン・高速・軽量なクロスプラットフォーム・ファイルエクスプローラー**

  Built with Rust and Tauri v2

  [![License](https://img.shields.io/badge/license-MIT-blue.svg)](../LICENSE)
  [![Rust](https://img.shields.io/badge/rust-stable-orange.svg)](https://www.rust-lang.org)
  [![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-lightgrey.svg)](#対応プラットフォーム)
  [![Tauri](https://img.shields.io/badge/Tauri-v2-24c8db.svg)](https://v2.tauri.app)

  [English](../README.md) · 日本語

  <img src="../assets/doc/screenshot.png" alt="Laplace スクリーンショット" width="880">

  ---

  OKLCH セマンティックトークン体系 **Precision Observatory** に基づく静かで高密度なインターフェースと、安全にロールバック可能なファイル操作を備えたネイティブ・ファイルエクスプローラーです。

</div>

## 対応プラットフォーム

| プラットフォーム | 状態 | 備考 |
| --- | --- | --- |
| Linux（Wayland / X11） | 対応 | システムの WebKitGTK 4.1 とネイティブウィンドウ装飾を使用（`.deb` / `.rpm` / `.AppImage` / AUR `pacman`） |
| macOS | 対応 | 信号機ボタンと上部ドラッグストリップを備えた `Overlay` タイトルバー（`.app` / `.dmg`） |
| Windows（10 / 11） | 対応 | WebView2 とネイティブウィンドウ装飾を使用（NSIS `.exe` / `.msi` インストーラー） |

## インストール

### Arch Linux / CachyOS（AUR）

```bash
paru -S laplace
# または
yay -S laplace
```

ローカルのクローンから直接 `pacman` パッケージとしてビルド・導入する場合：

```bash
./scripts/setup-cachyos.sh   # 初回のみ
pnpm --dir ui install --frozen-lockfile
cargo tauri build -b pacman
(cd target/release/bundle/pacman && makepkg -si)
```

### Windows / macOS / Debian / Ubuntu / Fedora

[GitHub Releases](https://github.com/IrorI-D-Hexate/laplace/releases) から各環境向けのインストーラー（Windows は `.exe` / `.msi`、macOS は `.dmg`、Linux は `.deb` / `.rpm` / `.AppImage`）を取得するか、`cargo tauri build` でソースからビルドします（[ビルドと実行](#ビルドと実行)を参照）。

### 既定のファイルマネージャーに設定する（Linux・任意）

```bash
xdg-mime default laplace.desktop inode/directory
```

## 機能

### Precision Observatory UI と 3 ペインワークスペース
- **3 層 OKLCH デザインシステム**：`Token`・`Primitive`・`Feature` の 3 層を厳格に分離（[`DESIGN.md`](../DESIGN.md)）し、静かなクローム（Quiet Chrome）、1px ヘアライン、カッパーアンバーの選択インジケータ、OS 設定に追従するライト / ダークテーマを備えています。
- **リサイズ可能な 3 ペイン構成**：48px の左 `WorkspaceRail`、インセットカプセル型 `PathBar`、26px の下部 `TelemetryBar` に囲まれた、`Sidebar`・中央 `Listing`・右 `PreviewPane` インスペクタの 3 ペインレイアウト。
- **仮想スクロール対応のリスト / グリッド表示**：数万件のエントリでも滑らかに動作し、列のソート・幅変更、フォルダ常時先頭配置、数値の `tabular-nums` 桁揃え、`Makefile` と `makefile` の決定論的な並び順を保証します。
- **安全なインスペクタプレビュー**：行番号ガター付き等幅 `CodeViewer`、透過確認用の 16px チェッカーボード背景と MIME / サイズバッジを備えた画像プレビュー、2 カラム整列の `PropertyList` メタデータ表示。

### 日常のファイル操作（`v0.3.0`）
- **新規作成とインラインリネーム**：衝突しない初期名を自動採番する新規フォルダ（`Ctrl+Shift+N` / `⌘⇧N`）・新規ファイル作成と、拡張子を除いたステム自動選択に対応するインラインリネーム（`F2`。`.bashrc` 等の先頭ドットファイルやフォルダは全体選択、Linux / macOS / Windows での大文字小文字のみのリネームにも対応）。
- **クリップボードと右クリックメニュー**：切り取り行の減光表示（`opacity-50`）および `PreviewPane` でのテキスト選択コピーとの自動共存を備えたコピー / 切り取り / 貼り付け（`Ctrl+C/X/V` / `⌘C/X/V`）と、項目上・空白領域の右クリックコンテキストメニュー（フォルダ内への直接貼り付け、パスコピー、隠しファイル切替、再読み込み）。
- **ポインタイベント方式のドラッグ＆ドロップ**：Linux Wayland / WebKitGTK で不安定な HTML5 D&D を使わず、ポインタイベントで実装したアプリ内 D&D。フォルダ行・タイル、`Sidebar` の場所 / お気に入り / 最近のフォルダ / デバイス、`PathBar` の各パンくず要素へドロップして**移動**（Linux / Windows は `Ctrl`、macOS は `⌥` を押しながらで**コピー**）できるほか、OS 外部ファイラからのファイルドロップ（`DropOverlay`）にも対応。
- **安全な転送エンジンと競合解決**：同名衝突時に「上書き (`Overwrite`)」「スキップ (`Skip`)」「両方残す (`Keep both` 自動採番)」を選択可能。**`Overwrite` は既存項目を直接消去せず先に OS のゴミ箱へ退避**するため、誤上書きでもデータを失いません。ファイル ID による自己包含ループ防止、循環展開しないシンボリックリンク再作成、ボリュームをまたぐ 256 KB ストリーミング移動フォールバック、`TelemetryBar` でのリアルタイム進捗表示と即時キャンセルを備えています。
- **操作ジャーナルと GUI Undo**：ツールバーの `Undo` ボタンおよび `Ctrl+Z` / `⌘Z` により、作成・リネーム・コピー・移動・ゴミ箱退避付き上書き・ゴミ箱移動を安全にロールバックできます。

### 場所・ゴミ箱・ファイルシステム安全性
- **サイドバーとゴミ箱ビュー**：ローカライズ済み XDG ユーザーディレクトリ（`~/ダウンロード` など）、お気に入り、最近のフォルダ、マウント済みボリュームに加え、復元およびモーダル確認付き完全削除を備えたゴミ箱ビュー（Linux は FreeDesktop 仕様）を搭載。
- **Unicode 正規化フィルタと自動監視**：Unicode NFC 正規化によるフォルダ内絞り込み（`Ctrl+F` / `⌘F`。macOS の NFD ファイル名も一致）と、アクセスイベントを無視して無限リロードを防ぐ非再帰ディレクトリ監視。
- **特殊ノード防御と `PathRef`**：`/proc`・`/sys`・`/dev`・FIFO・デバイス・ソケットはプレビューでも転送でも自動読み込みせず、Linux の非 UTF-8 バイト列パスや Windows パスを `PathRef` で欠損なく往復します。

### キーボードショートカット

| 操作 | Linux / Windows | macOS |
| --- | --- | --- |
| 戻る / 進む | `Alt+Left` / `Alt+Right` | `⌘[` / `⌘]`、`⌘←` / `⌘→` |
| 親フォルダへ | `Alt+Up`、`Backspace` | `⌘↑` |
| 開く | `Enter` | `Enter`、`⌘↓` |
| 新規フォルダ | `Ctrl+Shift+N` | `⌘⇧N` |
| 名前の変更 | `F2` | `F2` |
| コピー / 切り取り / 貼り付け | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | `⌘C` / `⌘X` / `⌘V` |
| 元に戻す（Undo） | `Ctrl+Z` | `⌘Z` |
| ゴミ箱へ移動 | `Delete` | `⌘⌫` |
| すべて選択 | `Ctrl+A` | `⌘A` |
| 隠しファイルの表示切替 | `Ctrl+H` | `⌘⇧.` |
| フォルダ内の絞り込み | `Ctrl+F` | `⌘F` |
| リスト / グリッド表示 | `Ctrl+1` / `Ctrl+2` | `⌘1` / `⌘2` |
| 再読み込み | `F5`、`Ctrl+R` | `⌘R` |
| ドラッグ時のコピー修飾キー | `Ctrl` + ドラッグ | `⌥` + ドラッグ |

## `v1.0.0` ロードマップ

| マイルストーン | 内容 |
| --- | --- |
| `v0.2.9`（完了） | "Orbital Lens" アプリアイコン刷新 & 3 層 OKLCH **Precision Observatory** UI 基盤 |
| `v0.3.0`（現在） | 日常のファイル操作、競合解決、ポインタ D&D、右クリックメニュー、操作ジャーナル & GUI Undo |
| `v0.4.0` | 右上 `AccountHub` & `Settings` ワークスペース（`settings.json` アトミック永続化、テーマ / 密度 / キーマップ編集、左レール表示設定、`keyring` による OS キーチェーン連携、`journal.jsonl` 永続化） |
| `v0.5.0` | `Search` & AI コンテキスト（純 Rust `ripgrep` クレート群による高速ファイル名・全文正規表現ストリーミング検索、トークン予算付きスマートディレクトリツリー、純 Rust シンボルアウトライン抽出） |
| `v0.6.0`–`v0.7.0` | `Git` 統合（追跡リポジトリ管理、コミット履歴レーングラフ & Unified Diff インスペクタ、GUI Stage / Commit / Branch / Push / Pull） |
| `v0.7.5`–`v0.7.6` | `AI Agent` MCP / CLI & Observatory GUI（ヘッドレス `laplace-mcp`、正規化パスによる Allowed Roots RO/RW 境界強制、秘密ファイル保護、`dry_run` 一括操作、破壊的 / 大量操作の GUI 承認キュー、リアルタイム可視化 & ワンクリック Undo） |
| `v0.8.0`–`v0.9.0` | `S3` 互換クラウドストレージ（OS キーチェーン連携の AWS S3 / Cloudflare R2 / MinIO / Wasabi プロファイル、バケット階層閲覧 & HTTP `Range` プレビュー、ストリーミング UL/DL 転送キュー & 署名付き URL） |
| `v1.0.0` | 全ワークスペース横断ショートカット、大規模ディレクトリ / リポジトリ負荷検証 & 正式リリース |

## 開発

### リポジトリ構成

```text
crates/laplace-core/   UI 非依存の Rust コア（一覧・プレビュー・ファイル操作・ジャーナル・場所・監視・ゴミ箱）
src-tauri/             Tauri v2 ホスト（パッケージ `laplace`：IPC コマンド、転送レジストリ、ウィンドウ設定）
ui/                    フロントエンド（`laplace-ui`：React 19 + TypeScript + Vite + Tailwind CSS v4、Token/Primitive/Feature 3 層構成）
```

UI の 3 層アーキテクチャおよびセマンティックトークン規約の詳細は [`DESIGN.md`](../DESIGN.md) を参照してください。

### 前提条件

- Rust（stable、`rust-toolchain.toml` で固定）
- Node.js と pnpm
- Tauri CLI v2：`cargo install tauri-cli --version "^2"`、または `pnpm --dir ui install` 後に `pnpm --dir ui tauri` を使用
- Linux のシステムライブラリ：
  - Arch / CachyOS：`./scripts/setup-cachyos.sh`（環境確認は `./scripts/check-env.sh`）
  - Debian / Ubuntu：`sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
- macOS：Xcode Command Line Tools（`xcode-select --install`）
- Windows：Microsoft C++ Build Tools（C++ によるデスクトップ開発）および WebView2（Windows 10/11 に標準搭載）

### ビルドと実行

リポジトリのルートで実行します：

```bash
pnpm --dir ui install    # フロントエンド依存パッケージの導入
cargo tauri dev          # ホットリロード付き開発起動
cargo tauri build        # リリース用パッケージ生成（Linux: .deb/.rpm/.AppImage、macOS: .app/.dmg、Windows: .exe/.msi）
```

特定のフォルダを開いて起動する場合：`laplace /path/to/folder`

### チェック

`src-tauri` はコンパイル時に `ui/dist` を参照するため、先にフロントエンドをビルドしてから Rust 側の検査を実行します：

```bash
pnpm --dir ui build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### トラブルシューティング（Linux）

- **Wayland + NVIDIA でウィンドウが白（黒）くなる**：この組み合わせを検出すると、Laplace は `WEBKIT_DISABLE_DMABUF_RENDERER=1` を自動で設定します。`--disable-gpu` または `LAPLACE_DISABLE_GPU=1` で起動すると GPU 関連の回避策をすべて適用し、`LAPLACE_DISABLE_GPU=0` で自動設定を無効にできます。
- **「Automatic refresh is off」と表示される**：inotify の監視数の上限に達しています。上限を引き上げる（例：`sudo sysctl fs.inotify.max_user_watches=524288`）か、`F5` で手動再読み込みしてください。
- **ログの確認**：`RUST_LOG=laplace_lib=debug,laplace_core=debug laplace`

### AUR への公開（メンテナ向け）

AUR 用の定義一式は `packaging/aur/laplace/`（`PKGBUILD`、`.SRCINFO`、`.gitignore`）にあります。

- **自動公開**：GitHub Release（`v*` タグ）を公開すると、リポジトリ Secret に `AUR_SSH_PRIVATE_KEY`（任意で `AUR_USERNAME`、`AUR_EMAIL`）が設定されていれば、`.github/workflows/aur.yml` がリリースタグの SHA-256 を計算して `PKGBUILD` と `.SRCINFO` を更新し、`ssh://aur@aur.archlinux.org/laplace.git` へ自動 push します。
- **手動公開**：`v0.3.0` などのタグを push したあと、ローカルで `./scripts/update-aur.sh 0.3.0 --push` を実行します。

## コントリビューション

プルリクエストを歓迎します。送信前に[チェック](#チェック)の全コマンドが通ること、および UI 変更が [`DESIGN.md`](../DESIGN.md) の規約に準拠していることを確認してください。

## ライセンス & リンク

- **ライセンス**: [MIT](../LICENSE)
- **リポジトリ**: https://github.com/IrorI-D-Hexate/laplace
- **Issues**: https://github.com/IrorI-D-Hexate/laplace/issues
- **派生元**: Laplace は [nohrs](https://github.com/noh-rs/nohrs)（MIT）から派生しています。
