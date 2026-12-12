# Laplace

Rust と Tauri v2 で作る、Linux・macOS・Windows 向けの**高速で柔軟性があり、拡張可能なファイルエクスプローラー**です。シームレスで高性能なインターフェースを通じて、日常的な使いやすさとパワーユーザー向けの機能性を両立することを目指しています。

## 対応プラットフォーム

| プラットフォーム | 状態 | 備考 |
| --- | --- | --- |
| Linux（Wayland / X11） | 対応 | システムの WebKitGTK 4.1 を使用 |
| macOS | 対応 | 信号機ボタン付きの Overlay タイトルバー |
| Windows（10 / 11） | 対応 | WebView2 を使用（NSIS `.exe` / `.msi` インストーラー） |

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

[GitHub Releases](https://github.com/IrorI-D-Hexate/laplace/releases) から各環境向けのインストーラー（Windows は `.exe` / `.msi`、macOS は `.dmg`、Linux は `.deb` / `.rpm` / `.AppImage`）を取得するか、`cargo tauri build` でソースから生成します（[ビルドと実行](#ビルドと実行)を参照）。

### 既定のファイルマネージャーに設定する（Linux・任意）

```bash
xdg-mime default laplace.desktop inode/directory
```

## 機能

* サイドバー・ファイル一覧・プレビューの 3 ペイン（幅はドラッグで変更可能）
* 数万ファイルでも滑らかな、仮想スクロール付きのリスト表示とグリッド表示
* 列ヘッダーでのソートと列幅の変更。フォルダは常に先頭、`Makefile` と `makefile` の順序も安定
* XDG ユーザーフォルダ（`~/ダウンロード` などの日本語名にも対応）、お気に入り、最近のフォルダ、マウント済みボリュームを表示するサイドバー
* テキストと画像の安全なプレビュー。FIFO・デバイス・`/proc`・`/sys` は読み込まない
* Unicode NFC 正規化によるフォルダ内の絞り込み（macOS で作られた NFD のファイル名も一致）
* 開いているフォルダの自動更新（inotify による非再帰の監視）
* ゴミ箱への移動と、ゴミ箱からの復元・完全削除（Linux は FreeDesktop 仕様）
* Linux の非 UTF-8 ファイル名も正しく表示・操作可能
* OS の設定に追従するライト / ダークテーマ

### キーボードショートカット

| 操作 | Linux / Windows | macOS |
| --- | --- | --- |
| 戻る / 進む | `Alt+←` / `Alt+→` | `⌘[` / `⌘]` |
| 親フォルダへ | `Alt+↑`、`Backspace` | `⌘↑` |
| 開く | `Enter` | `Enter`、`⌘↓` |
| 隠しファイルの表示切替 | `Ctrl+H` | `⌘⇧.` |
| フォルダ内の絞り込み | `Ctrl+F` | `⌘F` |
| 再読み込み | `F5`、`Ctrl+R` | `⌘R` |
| ゴミ箱へ移動 | `Delete` | `⌘⌫` |
| すべて選択 | `Ctrl+A` | `⌘A` |
| リスト / グリッド表示 | `Ctrl+1` / `Ctrl+2` | `⌘1` / `⌘2` |

## 開発

### リポジトリ構成

```text
crates/laplace-core/   UI 非依存のコア（一覧・プレビュー・場所・監視・ゴミ箱）
src-tauri/             Tauri v2 ホスト（パッケージ名 `laplace`。IPC コマンド、ウィンドウ設定）
ui/                    フロントエンド（パッケージ名 `laplace-ui`。React + TypeScript + Vite + Tailwind CSS）
```

### 前提条件

* Rust（stable、`rust-toolchain.toml` で固定）
* Node.js と pnpm
* Tauri CLI v2：`cargo install tauri-cli --version "^2"`。または `pnpm --dir ui install` の後に `pnpm tauri` で `ui/` 内の CLI を使う
* Linux のシステムライブラリ
  * Arch / CachyOS：`./scripts/setup-cachyos.sh`（パッケージを導入。`./scripts/check-env.sh` で確認）
  * Debian / Ubuntu：`sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf`
* macOS：Xcode Command Line Tools（`xcode-select --install`）
* Windows：Microsoft C++ Build Tools（C++ によるデスクトップ開発）および WebView2（Windows 10/11 に標準搭載）

### ビルドと実行

リポジトリのルート（または `src-tauri/`）で実行します。

```bash
pnpm --dir ui install    # フロントエンドの依存を導入
cargo tauri dev          # ホットリロード付きで起動
cargo tauri build        # リリース用パッケージ（Linux: .deb/.rpm/.AppImage、macOS: .app/.dmg、Windows: .exe/.msi）
```

特定のフォルダを開いて起動する場合：`laplace /path/to/folder`

### チェック

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck
```

### トラブルシューティング（Linux）

* **Wayland + NVIDIA でウィンドウが白（黒）くなる**：この組み合わせを検出すると、Laplace は `WEBKIT_DISABLE_DMABUF_RENDERER=1` を自動で設定します。`--disable-gpu` または `LAPLACE_DISABLE_GPU=1` で起動すると GPU 関連の回避策をすべて適用し、`LAPLACE_DISABLE_GPU=0` で自動設定を無効にできます。
* **「Automatic refresh is off」と表示される**：inotify の監視数の上限に達しています。上限を上げる（例：`sudo sysctl fs.inotify.max_user_watches=524288`）か、`F5` で再読み込みしてください。
* **ログの確認**：`RUST_LOG=laplace_lib=debug,laplace_core=debug laplace`

### AUR への公開（メンテナ向け）

AUR 用の定義一式は `packaging/aur/laplace/`（`PKGBUILD`、`.SRCINFO`、`.gitignore`）にあります。

* **自動公開**：GitHub Release（`v*` タグ）を公開すると、リポジトリ Secret に `AUR_SSH_PRIVATE_KEY`（任意で `AUR_USERNAME`、`AUR_EMAIL`）が設定されていれば、`.github/workflows/aur.yml` がリリースタグの SHA-256 を計算して `ssh://aur@aur.archlinux.org/laplace.git` へ自動 push します。
* **手動公開**：`v0.1.0` などのタグを push したあと、ローカルで `./scripts/update-aur.sh 0.1.0 --push` を実行します。

## 計画中の機能

### ナビゲーション & UI
* 複数のディレクトリを並行して開くためのタブと分割ビュー
* 画像、PDF、テキスト、Markdownのインラインプレビュー
* 素早いアクション検索のためのコマンドパレット（VS Code風）
* ファイルアイコンとカスタム絵文字ラベル

### ファイル操作
* `.txt` および `.md` ファイルのその場での編集
* 正規表現やメタデータルールを使用した一括リネーム
* 高度なドラッグ＆ドロップ（S3へのアップロード、Gitのステージングなど）
* 複数のコピー項目に対応したクリップボード履歴

### 検索 & インデックス
* Tantivy + ripgrepによる高速な全文検索（あいまい検索対応）
* タグ、種類、日付でフィルタリングされるスマートフォルダ
* プレビュー内（PDF、Markdown、コード）の検索
* ファイルの表示頻度、最新度、関連性などによるランキング

### ターミナル統合
* 現在のディレクトリに連動する内蔵PTY（仮想端末）
* ファイルパスをエスケープしてペーストするためのドラッグ操作
* ワンクリックでコマンドを実行するタスクランナー

### Git統合
* ステータスとブランチを表示するサイドバー
* 差分（Diff）プレビューとBlameビュー
* マージコンフリクト（競合）解消のためのUI

### S3互換ストレージ
* MinIO, Wasabi, Cloudflare R2 のサポート
* 転送キューと並列アップロード
* メタデータ編集と署名付きURL（Presigned URLs）の生成
* オフラインキャッシュと同期の復元

### 自動化 & 拡張機能
* カスタムUIや機能のためのプラグインシステム
* フォルダ監視アクション（自動タグ付け、自動転送など）
* 外部から制御するためのCLI / HTTP API
* SSH経由のリモートブラウジング

## コントリビューション (貢献)

コントリビューションを歓迎します！お気軽にプルリクエストを送信してください。

### コードスタイル

* **Rust (stable; `rust-toolchain.toml` によりツールチェーンを固定):** 標準的な規約に従ってください

## リンク

* **リポジトリ**: https://github.com/IrorI-D-Hexate/laplace
* **Issue**: https://github.com/IrorI-D-Hexate/laplace/issues
* **派生元**: Laplace は [nohrs](https://github.com/noh-rs/nohrs)（MIT）から派生しています
