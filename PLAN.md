# Nohrs → Laplace: GPUI から Tauri v2 への移行および Linux 対応計画書 (`PLAN.md`)

## 1. 背景と目的

現在の **Nohrs** は Rust 製の UI フレームワークである `gpui (0.2)` および `gpui-component (0.3)` を用いて構築されており、描画・ウィンドウ制御において macOS 固有フレームワーク（Metal, Cocoa, CoreFoundation, Objective-C ランタイム）および Xcode / Metal Toolchain に強く依存している。また、ウィンドウ上部には macOS 固有の信号機ボタン（Traffic Lights）を前提とした統合ツールバー設計が組み込まれている。

本改修では、GUI 基盤を **Tauri v2**（Rust バックエンド + WebView フロントエンド）へ移行するとともに、アプリケーション名を **「Laplace」** へ刷新することで以下を実現する。

1. **Linux / macOS のクロスプラットフォーム対応**: Linux（X11 / Wayland）および macOS の双方でネイティブかつ高速に動作するファイルエクスプローラーとする。
2. **既存 Rust コア資産の活用と責務分離**: UI に混在しているファイル操作・プレビュー・パス解決ロジックを UI 非依存のコアライブラリ（`laplace-core`）へ整理し、将来計画されている CLI / HTTP API（`clap`, `axum`）・全文検索（Tantivy）・内蔵 PTY・Git・S3 統合の共通基盤とする。
3. **安全性の向上と保守性の確保**: 現行 UI 層に残存する `unsafe` コールバック実装や UI スレッド上の同期ファイル I/O を排除し、非同期 IPC と仮想スクロールを用いたスケーラブルな設計に刷新する。
4. **アプリケーション名「Laplace」への改称と内部識別子の統一**: 表示名・ウィンドウタイトル・配布パッケージ名を `Laplace`（`laplace`）に変更し、内部の Cargo クレート名・フロントエンドパッケージ名・バンドル ID・設定ディレクトリ等の命名をすべて準拠させる。

---

## 2. 現状コードベースの棚卸しと影響範囲

現行リポジトリの各モジュールに対する移行方針は以下のとおりである。

| 現行パス | 現在の役割・実装内容 | 移行方針 | Tauri v2 での移行先・対応内容 |
| --- | --- | --- | --- |
| `Cargo.toml` | 単一パッケージ `nohrs`（`gui` feature 付き） | **再編・改称** | Cargo Workspace ルートへ変更し、内部クレート名を `laplace-core` / `laplace` に改称 |
| `src/core/errors.rs` | `thiserror` による共通 `Error` / `Result` 型 | **再利用＋改修** | Tauri IPC (`#[tauri::command]`) の戻り値に使えるよう `serde::Serialize` 実装を追加し、`PermissionDenied`・`NotFound` 等のバリアントを拡充 |
| `src/core/telemetry/logging.rs` | `tracing-subscriber` 初期化 | **再利用** | Tauri 起動時のセットアップ処理でそのまま利用 |
| `src/models/file_entry.rs` | `FileEntry`, `FileKind` 定義（現在 UI からは未使用） | **統合・再設計** | `FileEntryDto` と二重定義になっているため統合し、シンボリックリンク先種別・隠しファイル属性・パーミッション情報を追加 |
| `src/services/fs/listing.rs` | `list_dir` / `list_dir_sync` によるディレクトリ一覧取得 | **再利用＋改修** | `spawn_blocking(...).await.unwrap()` のパニック排除、非 UTF-8 パス対策、ディレクトリへのシンボリックリンク判定を追加 |
| `src/gui/main.rs` | GPUI エントリポイント (`NohrsApp::run()`) | **置換・改称** | `src-tauri/src/main.rs` および `src-tauri/src/lib.rs`（バイナリ名 `laplace`）へ置換 |
| `src/ui/assets.rs` | `rust-embed` + `gpui::AssetSource` による SVG 埋め込み | **廃止** | フロントエンドバンドラ（Vite）による `assets/` 配信および `lucide-react` アイコンへ移行 |
| `src/ui/window/*` | `TrafficLightsHook` による macOS 信号機ボタン位置制御 | **置換** | `tauri.conf.json` と Rust 側 OS 分岐（`#[cfg(target_os = "macos")]` / Linux 向けウィンドウ装飾制御）へ置換 |
| `src/ui/theme.rs` | カラートークン定義（Tailwind `gray-50`〜`gray-900` 準拠） | **移植＋拡張** | CSS Variables / Tailwind CSS トークンへ移植（`ACCENT` 定数の色定義整理およびダークモード対応を含む） |
| `src/ui/app.rs` | `RootView`、左ナビゲーションレール（64px）、画面切替 | **再実装 (Web UI)** | フロントエンドの App Shell / Router / 状態ストアとして再実装 |
| `src/ui/components/layout/unified_toolbar.rs` | 高さ 36px のドラッグ領域＋アカウントポップアップメニュー | **再実装 (Web UI)** | `data-tauri-drag-region` と UI メニューコンポーネントで再実装（Linux 向けレイアウト最適化を実施） |
| `src/ui/components/layout/footer.rs` | 高さ 28px のステータスバー（現在は `FooterProps::default()` 固定） | **再実装 (Web UI)** | フロントエンド状態と連動させ、実際の選択件数・合計サイズ・現在パス・Git ブランチを表示 |
| `src/ui/components/file_list.rs` | `FileListDelegate`（`unsafe` ポインタ参照あり）、日付・サイズ整形 | **廃止／移植** | `unsafe` コードを廃止。整形処理は正確な日時ライブラリ / `Intl.DateTimeFormat` へ置換（現行 `format_date` の 365日/30日固定計算による日付ズレを解消） |
| `src/ui/components/pane.rs` | タブバー・分割ペインのプレースホルダー | **再実装 (Web UI)** | 将来のタブ・分割ビューを見据えたパネルレイアウトコンポーネントへ移行 |
| `src/pages/explorer.rs` | Explorer 本体（1,558行：履歴、パンくず、3ペインリサイズ、仮想リスト、グリッド、検索、プレビュー） | **分離＋再実装** | I/O・パス解決は Rust コアへ移動し、UI（仮想テーブル、仮想グリッド、列リサイズ、検索オーバーレイ）を Web フロントエンドで再実装 |
| `src/pages/{search,git,s3,extensions,settings}.rs` | 各機能ページのプレースホルダー画面 | **再実装 (Web UI)** | フロントエンドの各ルート／ビューとして移植し、段階的にバックエンド機能を接続 |

---

## 3. 主な改修点

### 3.1 リポジトリ構造の再編（Cargo Workspace 化）

将来計画されている CLI / HTTP API（`README.md` 記載）と Tauri GUI が同一のコアロジックを共有できるよう、単一クレート構成（`[features] gui`）から **Cargo Workspace + フロントエンドディレクトリ構成**へ改修する。

```text
laplace/                       # リポジトリルート（旧 nohrs）
├── Cargo.toml                 # Cargo Workspace ルート
├── crates/
│   └── laplace-core/          # UIフレームワーク非依存のコアライブラリ（旧 core, models, services）
│       ├── Cargo.toml         # name = "laplace-core" (lib: laplace_core)
│       └── src/
│           ├── core/
│           ├── models/
│           └── services/      # fs (listing, preview, watcher, trash, xdg), git, s3, search
├── src-tauri/                 # Tauri v2 デスクトップアプリケーション層
│   ├── Cargo.toml             # name = "laplace" (lib: laplace_lib, bin: laplace)
│   ├── build.rs
│   ├── tauri.conf.json        # productName = "Laplace", mainBinaryName = "laplace"
│   ├── tauri.linux.conf.json  # Linux固有ウィンドウ・バンドル設定
│   ├── tauri.macos.conf.json  # macOS固有タイトルバー（Overlay）設定
│   ├── capabilities/          # Tauri v2 ACL / 権限設定
│   │   └── default.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs
│       ├── commands/          # #[tauri::command] IPC ハンドラ群
│       └── state.rs           # Watcher・キャッシュ等のアプリ状態管理
├── ui/                        # Webフロントエンド（TypeScript + React + Vite + Tailwind CSS）
│   ├── package.json           # name = "laplace-ui"
│   ├── vite.config.ts
│   └── src/
│       ├── components/        # UnifiedToolbar, NavigationRail, Footer, VirtualFileTable, VirtualFileGrid 等
│       ├── pages/             # Explorer, Search, Git, S3, Extensions, Settings
│       ├── stores/            # エクスプローラー状態（履歴、選択、ソート、検索）
│       ├── lib/ipc.ts         # 型安全な Tauri invoke ラッパー
│       └── styles/theme.css   # 既存 theme.rs を移植した CSS 変数
└── assets/                    # アプリアイコン・ドキュメント画像等
```

#### フロントエンド技術選定の方針
- **推奨スタック**: **TypeScript + React + Vite + Tailwind CSS**
  - 現行 GPUI コードのスタイリングが Tailwind のユーティリティ体系およびカラーパレット（`theme.rs`）と 1:1 で対応しており、既存 SVG アセットもすべて **Lucide** アイコン（`lucide-react`）であるため移行コストが最小となる。
  - 計画機能にある内蔵ターミナル（`xterm.js`）、コード／Diff／コンフリクト解消 UI（CodeMirror 6 / Monaco）、仮想スクロール（`@tanstack/react-virtual`）、リサイズパネル（`react-resizable-panels`）とのエコシステム親和性が最も高い。
  - *(補足)* 軽量性を最優先する場合は SolidJS / Svelte 5、Rust 統一を重視する場合は Leptos (WASM) も選択肢となるが、ファイルエクスプローラーにおける仮想スクロール・複雑なドラッグ＆ドロップ・エディタ／PTY 統合の安定性から TypeScript + React を第一候補とする。

### 3.2 Rust バックエンド（`laplace-core` & `src-tauri`）の改修点

1. **UI 層に混在している I/O・OS 依存処理のバックエンド移管**
   - **ファイルプレビュー読み込み**: `ExplorerPage::open_preview`（`src/pages/explorer.rs`）で行われている UI スレッド上の同期 `std::fs::read`（最大 2MB）を `laplace_core::services::fs::preview` に分離し、非同期コマンド化する。バイナリ判定（NUL バイト検査 / MIME 推定）・読み取りバイト上限（`Read::take`）を実装し、画像・PDF プレビューには Tauri の `asset://` プロトコル（またはカスタムプロトコル）を利用する。
   - **ショートカット／特殊ディレクトリ解決**: `ExplorerPage::shortcuts` 内の `$HOME/Desktop` 等の英語名ハードコードを廃止し、`dirs` クレート（または Tauri Path API）を用いて OS 標準のユーザーディレクトリ（Linux の XDG User Dirs 対応）を解決するコマンド `fs_get_sidebar_places` を新設する。
2. **エラーハンドリングとシリアライズ対応**
   - `core::errors::Error` を構造化エラー DTO（`{ code: "permission_denied" | "not_found" | "io_error", message: String }`）へ変換して `serde::Serialize` を実装する。現行 `ExplorerPage::reload` のように `if let Ok(...)` でエラーを握り潰さず、権限不足やリンク切れを UI 上に明示できるようにする。
3. **IPC コマンド・イベント設計**
   - `fs_list_dir(path, show_hidden, sort_key, sort_asc, cursor, limit)`: ディレクトリ一覧の取得（ソート・フィルタリング対応）。
   - `fs_read_text_preview(path, max_bytes)`: テキスト／コード／Markdown（`syntect`, `comrak` 連携可能）の安全なプレビュー取得。
   - `fs_get_sidebar_places()`: Home / XDG フォルダ / マウント済みドライブ一覧の取得。
   - `fs_watch_directory(path)`: `notify` クレートで現在開いているディレクトリのみを監視し、変更時に Tauri イベント（`fs://dir-changed`）をフロントエンドへ発火。
   - `fs_trash_entries(paths)` / `fs_open_default(path)`: `trash` クレートによるゴミ箱移動、`tauri-plugin-opener` による既定アプリ起動。
4. **Tauri v2 Capabilities（セキュリティ・ACL）設計**
   - ファイルエクスプローラーは任意のパスへアクセスする必要があるため、フロントエンド JS から `@tauri-apps/plugin-fs` を無制限スコープで開放するのではなく、**ファイル操作はすべて Rust 側の `#[tauri::command]` にカプセル化**する。
   - Markdown や SVG プレビューによる XSS から IPC 呼び出しを保護するため、`tauri.conf.json` に厳格な CSP を設定し、プレビュー描画時には HTML サニタイズ（または `sandbox` 属性付き要素での隔離）を徹底する。

### 3.3 フロントエンド UI の改修点

1. **既存 UI・UX の忠実な再現と改善**
   - **App Shell**: 上部 `UnifiedToolbar`（アカウントメニュー付き）、左端 64px ナビゲーションレール（Explorer / Search / Git / S3 / Extensions / Settings）、下部 28px ステータスフッター（選択数・総アイテム数・サイズ・現在パスをリアルタイム反映）。
   - **Explorer ヘッダー**: 戻る／進む履歴スタック、5階層超の自動省略（`…`）付き Breadcrumb、アイテム件数表示、List / Grid 表示切替トグル、検索トグルボタン。
   - **3ペイン水平リサイズ**: 左サイドバー（`180px〜360px`）、中央ファイル一覧（可変）、右プレビューペイン（`240px〜600px`）。
   - **仮想化 List View & Grid View**:
     - List View は列ヘッダークリックでのソート（ディレクトリ優先＋昇順/降順）、列境界ドラッグによる列幅リサイズ、ゼブラストライプ、拡張子を維持した中央省略（`truncate_middle`）を移植する。
     - 現行 GPUI 版の Grid View（`render_grid_view`）は仮想化されておらず全要素を生成していたため、Tauri 版では **List View・Grid View の双方に仮想スクロール（`@tanstack/react-virtual`）を適用**し、数万ファイルでも 60fps を維持する。
   - **シングル／ダブルクリック・キーボード操作**: シングルクリックで選択＆ファイルプレビュー更新、ダブルクリックまたは `Enter` でディレクトリ遷移／ファイルアクティブ化、`Ctrl+F`（macOS は `Cmd+F`）および `Escape` でのフローティング検索バー開閉。

### 3.4 ビルド・依存関係・リポジトリ設定の改修点

- `Cargo.toml` から `gpui`, `gpui-component`, `rust-embed` および `gui` feature ゲートを削除し、macOS Xcode / Metal Toolchain 前提を撤廃する。
- `.gitignore` の末尾にある `/.github` の除外指定を削除し、Linux / macOS 両対応の GitHub Actions ビルド・テストワークフローを管理可能にする。

### 3.5 アプリケーション名「Laplace」への改称と内部パッケージ名の統一

移行にあわせ、旧名称 `Nohrs` / `nohrs` をすべて **`Laplace` / `laplace`** へ統一する。変更対象となる識別子・設定箇所は以下のとおりである。

| 対象レイヤー | 旧名称 (`Nohrs`) | 新名称 (`Laplace`) | 備考・注意点 |
| --- | --- | --- | --- |
| アプリ表示名 / ウィンドウタイトル | `Nohrs` | **`Laplace`** | `tauri.conf.json` (`productName`, `app.windows[].title`)、`ui/index.html` (`<title>`) |
| 実行バイナリ名 | `nohrs` | **`laplace`** | `src-tauri/Cargo.toml` (`[[bin]]`), `tauri.conf.json` (`mainBinaryName`) |
| Rust コアクレート名 | `nohrs` (単一構成) | **`laplace-core`** (`laplace_core`) | `crates/laplace-core/Cargo.toml` |
| Tauri ホストクレート名 | ― (`src/gui/main.rs`) | **`laplace`** (lib: `laplace_lib`) | `src-tauri/Cargo.toml`（Tauri v2 規約に準拠） |
| フロントエンドパッケージ名 | ― | **`laplace-ui`** | `ui/package.json` (`"name": "laplace-ui"`) |
| バンドル識別子 (`identifier`) | ― | **`com.laplace.explorer`**（例） | macOS バンドル拡張子との衝突を避けるため、末尾を `.app` にしない逆ドメイン形式を指定する（Tauri v2 制約） |
| Linux パッケージ / Desktop Entry | ― | **`laplace`** / `laplace.desktop` | `.deb`, `.rpm`, `.AppImage` パッケージ名、Wayland `app_id` / X11 `WM_CLASS` |
| 設定・データ・キャッシュ保存先 | ― | **`laplace`** | Linux XDG (`~/.config/laplace`, `~/.local/share/laplace`, `~/.cache/laplace`)、macOS (`~/Library/Application Support/com.laplace.explorer`) |
| 環境変数・ログターゲット | `nohrs` | **`LAPLACE_*`** / `laplace*` | 例: `LAPLACE_DISABLE_GPU=1`, `RUST_LOG=laplace=info,laplace_core=info` |
| 旧コード上の型名・ドキュメント | `NohrsApp`, `# Nohrs` | 廃止 / **`# Laplace`** | 旧 `NohrsApp` 構造体は廃止し、`README.md`・`docs/README.ja.md` 内の名称・画像 alt・実行例をすべて `Laplace` / `laplace` に更新 |

---

## 4. Linux 向け改修についての問題点と対策

macOS 専用に設計された GPUI アプリを Tauri v2 で Linux に対応させるにあたり、以下の **5領域・計16項目のLinux固有課題**が存在する。設計段階からこれらへの対策を組み込む必要がある。

### 4.1 WebKitGTK・ディスプレイサーバ（Wayland / X11）・描画周りの問題

1. **WebKitGTK + NVIDIA / Wayland 環境での白画面・描画クラッシュ問題**
   - **問題点**: Tauri v2 は Linux 上でシステム共有の `webkit2gtk-4.1`（GTK3 ベース）を使用する。Wayland 環境かつ NVIDIA プロプライエタリドライバ（または一部 Mesa 環境）において、WebKitGTK の DMA-BUF レンダラ不具合によりウィンドウが真っ白／真っ黒になる、あるいは起動直後にクラッシュする事象が頻発する。
   - **対策**: 起動時の CLI フラグ（`--disable-gpu` 等）や設定ファイル、または Linux 環境検出時に必要に応じて `WEBKIT_DISABLE_DMABUF_RENDERER=1` を `main()` の WebView 初期化前に設定できるフォールバック機構を用意し、トラブルシューティングドキュメントにも明記する。
2. **Wayland におけるウィンドウ位置制御・ドラッグ領域の制約**
   - **問題点**: 現行 `NohrsApp::run` では `Bounds::centered` で画面中央配置を行っているが、純粋な Wayland コンポジタ（GNOME Mutter, KDE KWin, Sway, Hyprland 等）ではプロトコル仕様上アプリ側からの絶対座標取得・指定が制限される。また、カスタムタイトルバーのドラッグ移動も `data-tauri-drag-region`（内部で GTK / Wayland の interactive move を呼ぶ）に正しく委譲しないと動作しない。
   - **対策**: `tauri.conf.json` の `"center": true` を利用しつつ座標永続化プラグイン（`tauri-plugin-window-state`）を導入する際も Wayland でエラーにならないよう許容し、ドラッグ領域には子ボタン要素へ伝播しない形で `data-tauri-drag-region` を付与する。
3. **HiDPI / Fractional Scaling（125%, 150% スケーリング）と座標ズレ**
   - **問題点**: Linux（特に Wayland の分数スケーリングや XWayland 混在環境）では GTK3 / WebKitGTK のスケーリング時にフォントの滲みや、マウス座標の物理ピクセル／論理 CSS ピクセル換算ズレが生じることがある。
   - **対策**: 列幅リサイズやペイン分割のドラッグ計算はすべて Web 標準の `PointerEvent`（CSS 論理ピクセル `clientX` + `setPointerCapture`）で完結させ、OS ウィンドウ座標との混在を避ける。
4. **WebKit（JavaScriptCore）の挙動差と日本語（CJK）フォントフォールバック**
   - **問題点**: Linux 版 Tauri のレンダリングエンジンは Chromium（Blink）ではなく **WebKitGTK** である。CSS スクロールバー仕様（`::-webkit-scrollbar` と標準 `scrollbar-width`）、大量 DOM ノード時のレイアウト性能、および最小構成の Linux ディストリビューションにおける CJK フォント未導入時の豆腐化（文字化け）が起きやすい。
   - **対策**: フォントファミリーに `"Noto Sans CJK JP", "Hiragino Sans", system-ui, sans-serif` 等の Linux / macOS 双方をカバーするフォールバックを定義し、開発中も Chromium ブラウザだけでなく Linux 実機の WebKitGTK WebView 上でプロファイリングを行う。

### 4.2 ウィンドウ装飾（CSD vs SSD）と macOS 信号機ボタン依存の問題

5. **`TrafficLightsHook` と `UnifiedToolbar` の Linux における不整合**
   - **問題点**: 現行の `src/ui/window/traffic_lights.rs` および `unified_toolbar.rs` は、macOS の透明タイトルバー（`appears_transparent = true`）と左上の信号機ボタン（閉じる・最小化・最大化）を高さ 36px のツールバー内に重ねて配置する前提で作られている。Linux には信号機ボタンが存在せず、さらにデスクトップ環境ごとにウィンドウ装飾文化（GNOME の CSD、KDE/XFCE の SSD、i3/Hyprland 等タイル型 WM のタイトルバーなし）が大きく異なる。
   - **問題となるケース**:
     - Linux で `decorations: true`（OS 標準タイトルバーあり）のまま `UnifiedToolbar`（36px）を表示すると、「OS タイトルバー」の下に「右端にアカウントアイコンがあるだけの空白バー」が二重に並び、縦領域を無駄に消費する。
     - 逆に Linux で一律 `decorations: false`（フレームレス）にすると、閉じる／最大化／最小化ボタンやウィンドウ境界のリサイズハンドル・影を自前実装する必要があり、X11 / タイル型 WM 環境でリサイズ不能や違和感の原因になる。
   - **対策**: `@tauri-apps/plugin-os` および `tauri.macos.conf.json` / `tauri.linux.conf.json` でプラットフォーム別に最適化する。
     - **macOS**: `titleBarStyle: "Overlay"`, `hiddenTitle: true` を設定し、現行どおり `UnifiedToolbar` 左側に信号機ボタン用の余白（約 `76px`）を確保する。
     - **Linux**: デフォルトは OS・WM との互換性が高いネイティブ装飾（`decorations: true`）を採用し、`UnifiedToolbar` のアカウントボタンを Explorer ヘッダー（パンくずリスト・検索ボタン行）の右端へ統合して空白バーを排除する。あわせて設定（Settings）からカスタムタイトルバー（CSD モード）へ切り替え可能な構成とする。

### 4.3 ファイルシステム仕様の差異（Linux ext4/btrfs/procfs vs macOS APFS）

6. **非 UTF-8 ファイル名・パスの破損問題（重要）**
   - **問題点**: macOS（APFS）ではファイル名が UTF-8 に強制されるが、Linux のファイルシステム（ext4, XFS 等）では `/` と `\0` を除く**任意のバイト列（非 UTF-8 含む）**が有効なファイル名となる。現行 `src/services/fs/listing.rs` の `path.to_string_lossy().to_string()` のままでは、非 UTF-8 バイトが `U+FFFD`（置換文字）に置換された文字列がフロントエンドへ渡り、そのパス文字列を再度 Rust 側に渡して開こうとすると **`NotFound` エラーで一切操作できなくなる**。
   - **対策**: `FileEntryDto` には表示用の `display_name: String`（lossy 可）とは別に、生の `OsString` / Unix バイト列を安全に往復できる識別子（例: UTF-8 妥当な場合はそのまま文字列、非 UTF-8 の場合は Base64 エンコードされた raw bytes フィールド `raw_path_b64: Option<String>`）を持たせ、バックエンドで正確に `PathBuf::from(OsStr::from_bytes(...))` へ復元する。
7. **Unicode 正規化（macOS NFD vs Linux NFC）による日本語検索不一致**
   - **問題点**: macOS で作成された日本語ファイル名（例: `が` = `か` + 結合濁点 `\u{3099}` の NFD 形式）を Linux 上（キーボード入力は NFC 形式）で開いた際、単純な `to_lowercase().contains()` では見た目上同じ文字でも一致せず検索漏れが発生する。
   - **対策**: 検索クエリとファイル名の照合時に Unicode NFC 正規化（Rust 側なら `unicode-normalization` クレート、JS 側なら `String.prototype.normalize("NFC")`）を適用する。
8. **大文字・小文字の区別（Case Sensitivity）**
   - **問題点**: macOS 標準（Case-insensitive APFS）と異なり、Linux は大文字・小文字を区別するため、同一ディレクトリ内に `Makefile` と `makefile`、`README.md` と `readme.md` が共存できる。
   - **対策**: ソート比較時に小文字化比較（`a.to_lowercase().cmp(&b.to_lowercase())`）で同値となった場合のタイブレーカーとして元の文字列比較（`then_with(|| a.cmp(b))`）を必ず入れ、表示順序の非決定性を防ぐ。また将来のリネーム・コピー衝突チェックでは OS/マウント先のケース感度を前提に実ファイル存在確認を行う。
9. **仮想ファイルシステム（`/proc`, `/sys`, `/dev`）と特殊ファイルの無限読み込みリスク**
   - **問題点**: Linux で `/` から移動すると `/proc`, `/sys`, `/dev`, `/run` にアクセスできる。現行 `ExplorerPage::open_preview` は `md.len() <= 2MB` を確認してから `std::fs::read(&path)` を呼んでいるが、Linux の `/proc` 配下の擬似ファイルは `md.len()` が `0` を返しつつ大量データを出力するものがあり、さらに FIFO（名前付きパイプ）やキャラクタデバイス（`/dev/urandom` 等）へのシンボリックリンクを踏んで `std::fs::read` すると**スレッドが永久ブロックまたはメモリ枯渇（OOM）**を起こす。
   - **対策**:
     - `std::os::unix::fs::FileTypeExt` を用いて `is_fifo()`, `is_char_device()`, `is_block_device()`, `is_socket()` を判別し、通常ファイル以外（および `/proc`, `/sys`, `/dev` 配下の特殊ノード）の自動プレビューを抑止する。
     - ファイル読み込み時は `md.len()` を過信せず、必ず `File::open(&path)?.take(MAX_PREVIEW_BYTES as u64).read_to_end(&mut buf)` で厳格にバイト上限を制限する。
10. **シンボリックリンク（ディレクトリリンク・リンク切れ）の扱い**
    - **問題点**: 現行 `listing.rs` は `fs::symlink_metadata` のみを見て `kind = "symlink"` としているため、Explorer 上でディレクトリを指すシンボリックリンクをダブルクリックしても `item.kind == "dir"` に合致せず、ディレクトリ遷移ができない。Linux ではシンボリックリンクが多用されるため致命的な使い勝手の悪化につながる。
    - **対策**: `symlink_metadata` でシンボリックリンクと判定した場合、追加で `fs::metadata(path)`（リンク先解決）と `fs::read_link(path)` を実行し、`is_symlink: true` フラグとは別にリンク先の到達可否（`broken`）および実体種別（`target_kind: "dir" | "file"`）を返却してディレクトリ遷移を可能にする。
11. **マウントポイント・外部メディア検出の違い**
    - **問題点**: macOS では外部ドライブが `/Volumes/*` に集約されるが、Linux ではディストリビューションやデスクトップ環境によって `/run/media/$USER/*`（udisks2）、`/media/$USER/*`（Ubuntu/Debian）、`/mnt/*`、`/run/user/$UID/gvfs/*`（SMB/SFTP 等の GVFS マウント）に分かれる。
    - **対策**: `sysinfo::Disks` または `/proc/mounts`（仮想 FS である `proc`, `sysfs`, `tmpfs`, `cgroup2`, `squashfs` 等を除外）を参照してサイドバーにマウント済みボリュームを列挙する。

### 4.4 デスクトップ環境統合・UX 慣習の違い

12. **XDG User Directories（日本語ロケールフォルダ名）への未対応**
    - **問題点**: 現行 `ExplorerPage::shortcuts()` は `$HOME` に `"Desktop"`, `"Downloads"`, `"Documents"`, `"Pictures"` を文字列結合している。日本語環境でインストールされた Linux では `xdg-user-dirs` により `~/デスクトップ`, `~/ダウンロード` 等が標準作成されるため、現行ロジックではショートカットが一切表示されない。
    - **対策**: `~/.config/user-dirs.dirs` を解釈する `dirs` クレート（`dirs::desktop_dir()`, `dirs::download_dir()` 等）を用いて実パスを解決する。
13. **ゴミ箱（FreeDesktop.org Trash 仕様）の閲覧と操作**
    - **問題点**: サイドバーに `"Trash"` 項目が存在するが、Linux のゴミ箱は macOS の `~/.Trash` のような単一ディレクトリではなく、FreeDesktop Trash 仕様に基づき `$XDG_DATA_HOME/Trash/files`（実体）と `$XDG_DATA_HOME/Trash/info/*.trashinfo`（元のパス・削除日時メタデータ）、さらに別パーティション上の `.Trash-$UID` に分散管理される。
    - **対策**: 削除操作には導入済みの `trash` クレート（`trash::delete_all`）を使用し、サイドバーの「Trash」表示は生ディレクトリを開くのではなく `trash::os_limited::list()` / `restore_all()` / `purge_all()` をラップした専用仮想ビューとして実装する。
14. **`inotify` 監視上限（`fs.inotify.max_user_watches`）問題**
    - **問題点**: macOS の `FSEvents` はディレクトリツリー全体の再帰監視が軽量だが、Linux の `inotify`（`notify` クレートが内部で使用）は**監視対象サブディレクトリ 1 つにつき 1 つの watch 記述子**を消費する。`$HOME` 等で `RecursiveMode::Recursive` を有効にすると容易に OS 上限（`ENOSPC`）に達し、他アプリ（VS Code 等）のファイル監視まで巻き込んで失敗させる。
    - **対策**: Explorer の自動リロード用監視は**現在表示中のカレントディレクトリに対する `RecursiveMode::NonRecursive` のみ**に限定し、ディレクトリ移動時に前の watch を確実に解除する。また `ENOSPC` 発生時はクラッシュさせず手動リロードへフォールバックしてユーザーに通知する。
15. **ドラッグ＆ドロップ（D&D）とキーボードショートカットの OS 差異**
    - **問題点**:
      - WebKitGTK（特に Wayland）では HTML5 ネイティブ D&D と外部ネイティブアプリ間のファイル D&D に制約がある。
      - キーボード操作の慣習が macOS Finder と Linux ファイルマネージャ（Nautilus / Dolphin / Thunar）で大きく異なる（例: macOS Finder は `Enter` でリネームだが、Linux（および現行 Nohrs）は `Enter` で開く・`F2` でリネーム。隠しファイル切替は macOS が `Cmd+Shift+.`、Linux が `Ctrl+H`）。
    - **対策**:
      - アプリ内 D&D（ペイン間移動、将来の S3 アップロード・Git ステージング）は WebKitGTK のバグ影響を受けないポインタイベントベース（`@dnd-kit` 等）で構築し、外部 OS からのファイルドロップには Tauri v2 の `onDragDropEvent` を使用する。
      - キーバインド層を抽象化し、Linux 標準（`Ctrl+H`: 隠しファイル、`Alt+Left/Right`: 戻る/進む、`Alt+Up`: 親階層、`F2`: リネーム、`Delete`: ゴミ箱）と macOS 標準を OS に応じて自動適用しつつカスタマイズ可能にする。

### 4.5 ビルド・パッケージング・将来機能の Linux 課題

16. **Linux パッケージ配布（AppImage / deb / rpm / Flatpak）とネイティブ依存**
    - **問題点**:
      - Tauri v2 のビルドおよび実行にはシステム側の `webkit2gtk-4.1`, `gtk3`, `librsvg2` 等が必要となる。
      - 新しい Ubuntu（24.04 等）上でビルドしたバイナリや `.AppImage` は `glibc` バージョンの問題で古いディストリビューション（Ubuntu 22.04, Debian 12 等）で起動できない。また Flatpak 配布時はサンドボックスによりホストのファイルシステムが隠蔽される。
      - 将来計画されている内蔵 PTY は `$SHELL` / `/etc/passwd` 解決が必要であり、S3 認証情報保存は Secret Service（`gnome-keyring` / `kwallet`）未起動の最小構成 Linux（タイル型 WM 環境等）へのフォールバックが必要となる。
    - **対策**: CI での Linux リリースビルド環境は `ubuntu-22.04` ベースに固定して `glibc` 互換性を確保し、`.deb` / `.rpm` / `.AppImage` を生成する。

---

## 5. 移行・実装手順

以下の 7 フェーズ（Phase 0 〜 Phase 6）で段階的に移行を実施する。各フェーズ完了時にビルド・テストが通る状態を維持する。

### Phase 0: Linux（CachyOS）/ macOS 開発環境の準備

1. **CachyOS システム依存パッケージの導入**（`pacman`）:
   ```bash
   sudo pacman -Syu --needed \
     webkit2gtk-4.1 \
     base-devel \
     curl \
     wget \
     file \
     openssl \
     appmenu-gtk-module \
     libappindicator \
     libayatana-appindicator \
     librsvg \
     xdotool \
     patchelf \
     gtk3
   ```
   *(※ 現行の CachyOS / Arch リポジトリでは旧 `libappindicator-gtk3` は `libappindicator` が `Provides` しており、`pkgconf` 等は `base-devel` に含まれる)*
2. **フロントエンド・Rust・Tauri v2 CLI ツールチェーンの準備**（CachyOS）:
   - CachyOS 公式リポジトリ（`cachyos-extra-v3` / `extra`）から `nodejs`, `pnpm`, `rustup`（`rust-toolchain.toml` 用）, およびビルド済み Tauri v2 CLI（`cargo-tauri`）を導入する:
     ```bash
     sudo pacman -S --needed nodejs pnpm rustup cargo-tauri
     rustup default stable
     ```
   - *(注意)* Arch の `rust` パッケージと `rustup` は競合する。既に `rust` が導入済みならそれを使う（`rust-toolchain.toml` は `stable` 指定のため問題ない）。同様に `cargo install tauri-cli` 済み（`~/.cargo/bin/cargo-tauri`）なら `cargo-tauri` パッケージは不要。
   - *(代替)* プロジェクトローカルで CLI バージョンを固定する場合は `ui/` 配下で `pnpm add -D @tauri-apps/cli` を使用する。
   - 上記 1・2 は `scripts/setup-cachyos.sh`（冪等・要 sudo）で一括実行でき、`scripts/check-env.sh`（root 不要・読み取りのみ）で充足状況を検証できる。`patchelf` は AppImage バンドル時のみ必要。
3. **リポジトリ設定の事前調整**:
   - `.gitignore` に `node_modules/`, `ui/dist/`, `src-tauri/gen/` を追加し、`/.github` の無視指定を削除する。

### Phase 1: Cargo Workspace 化と `laplace-core` の切り出し・改称

1. `crates/laplace-core`（パッケージ名 `laplace-core`、ライブラリ名 `laplace_core`）を作成し、現行の `src/core/`, `src/models/`, `src/services/` を移動して内部の `crate::` / クレート参照を整理する。
2. `laplace-core/Cargo.toml` から `gpui`, `gpui-component`, `rust-embed` を完全に除外し、Linux 上で `cargo test -p laplace-core` が Xcode / Metal なしで高速にビルド・実行できることを確認する。
3. ルート `Cargo.toml` から旧パッケージ名 `nohrs` の定義を撤廃し、Workspace 定義（`members = ["crates/laplace-core", "src-tauri"]`）に変更する（移行完了まで旧 GPUI コードは一時参照用に退避または別ブランチ参照とし、最終フェーズで完全削除する）。

### Phase 2: Linux 対応を考慮した `laplace-core` サービス層の強化

1. **共通エラーとモデルの整備**:
   - `core::errors::Error` に `serde::Serialize` 対応の構造化エラー変換を実装する。
   - `FileEntry` モデルを統一し、以下の情報を保持できるよう拡張する:
     - `name`（表示名）、`path` / `raw_path_b64`（非 UTF-8 パス安全復元用）
     - `kind`（`dir`, `file`, `symlink`, `fifo`, `device`, `socket`, `other`）
     - `target_kind`（シンボリックリンク先の種別）および `is_broken_link`
     - `is_hidden`（`.` 始まり判定）、`readonly` / Unix `mode`、`size`、`modified`
2. **安全なディレクトリ一覧・プレビューサービスの実装**:
   - `services::fs::listing`: `spawn_blocking` の `.unwrap()` 排除、隠しファイルフィルタ、ケース区別タイブレーカー付きソート、シンボリックリンク先メタデータ解決を実装する。
   - `services::fs::preview`: 特殊ファイル（`/proc`, `/dev`, FIFO, デバイス）のブロック回避、`Read::take()` による上限付き読み込み、UTF-8 / バイナリ判定を実装する。
   - `services::fs::places`: `dirs` クレートを用いた XDG ユーザーディレクトリ解決およびマウントポイント一覧取得を実装する。
   - `services::fs::watcher`: `notify` クレートによる**非再帰（`NonRecursive`）**のカレントディレクトリ監視マネージャと `inotify` 上限エラーハンドリングを実装する。
3. Linux 環境での単体テスト（非 UTF-8 ファイル名、ディレクトリへのシンボリックリンク、リンク切れ、権限なしディレクトリ、FIFO ファイル等）を追加しパスさせる。

### Phase 3: Tauri v2 ホスト（`src-tauri` / `laplace`）と IPC 層の構築

1. `src-tauri` クレートをパッケージ名 `laplace`（lib 名 `laplace_lib`、バイナリ名 `laplace`）として初期化し、`laplace-core`, `tauri (v2)`, `tauri-plugin-opener`, `tauri-plugin-os`, `tauri-plugin-window-state` を追加する。
2. **IPC コマンドの実装** (`src-tauri/src/commands/`):
   - `fs_list_dir`, `fs_read_preview`, `fs_get_sidebar_places`, `fs_watch_dir`, `fs_unwatch_dir`, `fs_trash_items`, `fs_list_trash`, `fs_restore_trash` を実装する。
3. **アプリケーション識別子（「Laplace」）およびプラットフォーム別ウィンドウ構成の設定**:
   - `tauri.conf.json`: `"productName": "Laplace"`, `"mainBinaryName": "laplace"`, `"identifier": "com.laplace.explorer"`（末尾 `.app` を避けた逆ドメイン識別子）、ウィンドウタイトル `"Laplace"`、デフォルトサイズ `1280x780`、厳格な CSP、`assetProtocol` の有効化を設定する。
   - `tauri.macos.conf.json`: `titleBarStyle: "Overlay"`, `hiddenTitle: true` を設定する（生成バンドルは `Laplace.app` / `Laplace_*.dmg` となる）。
   - `tauri.linux.conf.json`: `decorations: true` を基本とし、Linux パッケージ名 `laplace` および `.desktop` メタデータ（表示名 `Laplace`、カテゴリ `System;FileTools;FileManager;`、MIME `inode/directory`）を設定する。
   - `src-tauri/src/main.rs`: Linux 向けの WebKitGTK 描画フラグ（`--disable-gpu` / `LAPLACE_DISABLE_GPU=1` による環境変数フォールバック）と `init_logging()` を組み込む。
4. **Capabilities 設定** (`src-tauri/capabilities/default.json`):
   - メインウィンドウに対して最小限のコアウィンドウ権限・`opener` 権限のみを許可し、ファイル操作は自作 Rust コマンド群に限定する。

### Phase 4: Web フロントエンド基盤（`laplace-ui`）と App Shell の実装

1. `ui/` ディレクトリにパッケージ名 `laplace-ui` として Vite + React + TypeScript + Tailwind CSS 環境を構築し（`ui/index.html` の `<title>Laplace</title>` を設定）、`@tauri-apps/api`, `@tanstack/react-virtual`, `react-resizable-panels`, `lucide-react` を導入する。
2. `src/ui/theme.rs` のカラートークンを CSS Variables（`theme.css`）として定義する。
3. **App Shell の構築**:
   - OS 判定フック（`usePlatform()`）を用意し、macOS では信号機ボタン余白付きの `UnifiedToolbar`（`data-tauri-drag-region` 付き）、Linux ではネイティブタイトルバーと調和する統合ヘッダーレイアウトに切り替える。
   - アカウントポップアップメニュー（Profile, Settings, Keymap, Themes, Icon Themes, Extensions, Sign Out）を実装する。
   - 左側 64px ナビゲーションレール（6 ページ切替）と、エクスプローラー状態にリアルタイム連動する下部 28px `Footer`（ステータスバー）を実装する。
   - プレースホルダー 5 ページ（`Search`, `Git`, `S3`, `Extensions`, `Settings`）の画面を移植する。

### 実装メモ（Phase 1〜4 完了時点、2026-12-12）

Phase 1〜4 は `feat/laplace-tauri` ブランチで実装済み。計画から変更・追加した点:

- **旧 GPUI コードの退避先**: `src/` 全体を `legacy/gpui-src/` へ移動した（ワークスペース外で、ビルド対象外）。Phase 6 でこのディレクトリを削除する。
- **画像プレビュー**: `assetProtocol` を任意パスに開放する代わりに、画像ファイル（通常ファイル・拡張子判定・64MB 上限）だけを返すカスタムスキーム `preview://`（`src-tauri/src/protocol.rs`）を実装した。URL は生パスバイトの base64url で、非 UTF-8 パスも扱える。
- **非 UTF-8 パス**: 全 DTO が `PathRef { path, rawPathB64? }` 形式。フロントエンドは受け取ったオブジェクトをそのまま返す（`ui/src/lib/ipc.ts`）。
- **追加コマンド**: `app_get_launch_dir`（`.desktop` の `Exec=laplace %F` / `MimeType=inode/directory` で渡されたフォルダを開く）、`fs_purge_trash`、`fs_open_default`。
- **NVIDIA + Wayland**: 検出時は `WEBKIT_DISABLE_DMABUF_RENDERER=1` を自動設定する（`LAPLACE_DISABLE_GPU=0` で無効化、`=1` または `--disable-gpu` で合成モードも無効化）。
- **window-state**: 装飾は保存状態から復元しない。Wayland では位置も復元しない。
- **Linux のアカウントボタン**: 各ページ上部の `PageHeader` 右端に配置した（Explorer ヘッダーも同じ部品を使う）。CSD モードへの切替は未実装。
- **テーマ**: 旧 `ACCENT`（#DEA584 オレンジ）と `ACCENT_HOVER`（#2563EB 青）の不整合は、オレンジ系に統一して解消した。ダークモードは OS 設定に追従する。
- **アイコン**: lucide-react 1.x でブランドアイコン `Github` が削除されたため、Git ページは `GitBranch` を使う。
- **フロントエンドのツールチェーン**: Vite 8（Rolldown / Oxc）、TypeScript 7、Tailwind CSS v4、zustand。
- **Explorer**: Phase 4 時点の `ui/src/pages/Explorer.tsx` は、シェル・IPC・フッター連動を確認するための暫定実装。Phase 5 で置き換える。

### 実装メモ（Phase 5 完了時点、2026-12-12）

- **パンくず・親フォルダ**: 非 UTF-8 パスでも正しく辿れるよう、`ListResult` に `parent` と `breadcrumbs` を追加し、バックエンドで `Path::ancestors` から計算する。
- **監視の無限再読み込み対策**: 一覧取得時の `opendir` で inotify がアクセスイベント（`IN_OPEN` / `IN_CLOSE_NOWRITE`）を出すため、`DirWatcher` は `EventKind::Access` を無視する。回帰テスト `listing_or_reading_the_watched_dir_does_not_trigger_a_change` で検証済み。
- **ソートと検索はフロントエンド側**: ソート（Rust と同じ規則）と NFC 正規化した絞り込みは `ui/src/lib/entries.ts` で行い、再取得なしで即時に反映する。
- **サイドバーの Favorites / Recent**: フォルダ単位で `localStorage` に保存する（ファイルの「最近使った項目」ではない）。
- **キーバインド**: `ui/src/lib/keymap.ts` に OS 別の既定値を定義した。カスタマイズ UI は未実装。`F2`（リネーム）はリネーム機能と合わせて追加する。
- **未実装**: リネーム・コピー・移動・新規フォルダ、D&D（アプリ内 `@dnd-kit` / 外部 `onDragDropEvent`）、グリッド表示のサムネイル、ペイン幅の永続化、CSD モード切替。

### Phase 5: Explorer ページの完全移植と Linux UX 対応

1. **状態管理とナビゲーション**:
   - カレントディレクトリ、戻る／進む履歴スタック、5階層超の自動省略付き Breadcrumb、隠しファイル表示トグル（Linux: `Ctrl+H` / macOS: `Cmd+Shift+.`）を実装する。
   - `fs://dir-changed` イベントを購読し、外部でファイル変更があった際に一覧を自動更新する。
2. **3ペインリサイズレイアウト**:
   - 左サイドバー（Home、Favorites、Recent、Trash 仮想ビュー、および XDG 対応ショートカット／マウント一覧）
   - 中央ファイルリスト領域（List / Grid 切替）
   - 右プレビューペイン（テキストプレビュー、画像プレビュー、メタデータ表示、大容量／特殊ファイル時の安全な案内表示）
3. **仮想スクロール付き List View / Grid View**:
   - List View: `@tanstack/react-virtual` による高速仮想テーブル、列ヘッダーソート、Pointer Capture による滑らかな列幅リサイズ、拡張子保持型の中央省略（`truncateMiddle`）を実装する。
   - Grid View: レスポンシブ列数計算付きの仮想グリッドを実装し、大量ファイル格納ディレクトリ（`/usr/bin` や `node_modules` 等）でも遅延なく描画できるようにする。
4. **フローティング検索バーとキーボードナビゲーション**:
   - `Ctrl+F` / `Cmd+F` で開閉する右上フローティング検索バー（NFC 正規化フィルタリング＋一致件数表示）を実装する。
   - 矢印キー移動、`Enter` でのディレクトリ遷移／ファイルオープン、`Alt+Up` / `Backspace` 等での親階層移動、`Delete` でのゴミ箱移動を実装する。

### Phase 6: 実機検証・パッケージング・旧 GPUI コード撤去・ドキュメント更新

1. **Linux / macOS 双方での検証**:
   - Linux（Wayland および X11 環境）にて、WebKitGTK 描画、HiDPI スケーリング、日本語（XDG フォルダ・NFC/NFD 混在ファイル）、非 UTF-8 ファイル名、`/proc`・`/dev` 閲覧時の安全性、シンボリックリンク遷移、ゴミ箱操作、`inotify` 更新を検証する。
   - macOS にて、Overlay タイトルバー＋信号機ボタン位置、ドラッグ移動、キーボードショートカットを検証する。
2. **旧 GPUI コード・旧名称（`nohrs`）残存箇所の撤去とクリーンアップ**:
   - 退避済みの旧 GPUI コード `legacy/gpui-src/`（旧 `src/gui/`, `src/ui/`, `src/pages/`、`NohrsApp` 等）を削除し、リポジトリ全体で不要な `nohrs` / `Nohrs` の参照が残っていないことを確認する。
   - `cargo clippy --workspace -- -D warnings` およびフロントエンドの型チェック・Lint を通過させる。
3. **パッケージングと CI/CD・README 更新**:
   - `cargo tauri build` で Linux 向け（`laplace_*.deb`, `laplace-*.rpm`, `Laplace_*.AppImage`）および macOS 向け（`Laplace.app`, `Laplace_*.dmg`）バンドルを生成・動作確認する。
   - GitHub Actions（`ubuntu-22.04` および `macos-latest` マトリクス）を追加する。
   - `README.md` および `docs/README.ja.md` のプロジェクト名を **Laplace** に改め、前提条件・ビルド手順・対応プラットフォームバッジを「macOS / Linux (Tauri v2)」へ更新する。

### 実装メモ（Phase 6 時点、2026-12-12）

完了:
- 旧 GPUI コード（`legacy/gpui-src/`）と、GPUI 専用だった `assets/icons/*.svg` を削除した。`nohrs` の残りは README の派生元クレジット URL（`https://github.com/noh-rs/nohrs`）だけ。
- README（英語・日本語）を Laplace / Tauri v2 向けに書き直した（対応プラットフォーム、機能、ショートカット、ビルド手順、Linux のトラブルシューティング）。
- GitHub Actions を追加した: `ci.yml`（`ubuntu-22.04` と `macos-latest` で fmt / clippy / test / フロントエンドのビルド）、`release.yml`（`v*` タグで `tauri-action` を使い、Linux と macOS ユニバーサルのインストーラーを下書きリリースに添付）。
- ルートに中継用の `package.json` を追加した。Tauri のビルド前コマンドは CLI を起動した場所によって実行ディレクトリが変わるため、`pnpm dev` / `pnpm build` がルートと `ui/` のどちらでも動くようにした。CLI はルートか `src-tauri/` から起動する（`cargo tauri ...` または `pnpm tauri ...`）。

未完了:
- **Linux パッケージの生成**: リリースバイナリ（`target/release/laplace`）はビルドできた。`.deb` / `.rpm` は GStreamer アセットプラグイン、AppImage は linuxdeploy を、それぞれ GitHub から取得する必要がある。開発用サンドボックスからは GitHub に接続できないため、まだ生成・動作確認していない。
- **パッケージのファイル名**: Tauri は `productName` を使うため、実際のファイル名は `Laplace_0.1.0_amd64.deb` の形になる（計画では `laplace_*.deb`）。パッケージ内部の名前とバイナリ名は `laplace`。
- **macOS での実機検証**、および GitHub Actions の実際の実行。
