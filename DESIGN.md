# Laplace デザインシステム (`DESIGN.md`)

Laplace の UI は **"Precision Observatory"（精密観測器）** をコンセプトに、静かな面（Quiet Chrome）とカッパーアンバー 1 色のアクセントで構成する。本書は `ui/src/` で画面を作る／変えるときの規約であり、レビュー時のチェックリストでもある。

---

## 1. 3 層アーキテクチャ

```text
ui/src/
├── styles/            Layer 1: Token      … 色・寸法の唯一の定義場所
│   ├── tokens.css         OKLCH セマンティック変数（ライト / ダーク）
│   └── base.css           Tailwind v4 @theme マッピング・リセット・CJK・スクロールバー
├── components/ui/     Layer 2: Primitive  … ドメイン知識を持たない汎用部品
└── features/          Layer 3: Feature    … 画面・ストア / IPC 接続
    ├── shell/             WorkspaceRail / AccountHub / TelemetryBar / WorkspaceToolbar
    ├── explorer/          Explorer ワークスペース
    └── search/ git/ s3/ settings/
```

### インポート制約

| 層 | import してよいもの | 禁止 |
| --- | --- | --- |
| `styles/*` | — | — |
| `components/ui/*` | `react`, `lucide-react`, `react-resizable-panels`, `lib/cx` | `stores/*`, `lib/ipc`, `features/*`、プラットフォーム判定 |
| `features/*` | `components/ui/*`, `stores/*`, `lib/*`, 同一 feature 内、`features/shell/*` | 生のカラー値（`#hex`, `rgb()`, `oklch()`）、Tailwind パレット色（`bg-gray-100`, `text-orange-500` 等） |

- Primitive はプラットフォームやストアを知らない。必要な情報は props（例: `AppFrame` の `macTitlebar`）で受け取る。
- 見た目の刷新は **Token → Primitive の順で完結させる** のが原則。Feature を触らずに済むよう、繰り返し出てくる見た目は Primitive に切り出す。
- 新しいワークスペースは `features/<name>/<Name>Workspace.tsx` を作り、`App.tsx` の `WORKSPACES` に登録する。ツールバーは必ず `features/shell/WorkspaceToolbar` を使う（Linux / Windows の AccountHub 配置を自動で処理するため）。

---

## 2. トークン

### 2.1 カラー（`styles/tokens.css`）

| 変数 | Tailwind ユーティリティ | 用途 |
| --- | --- | --- |
| `--surface-frame` | `bg-frame` | 外枠マットフレーム・48px レール・テレメトリバー |
| `--surface-panel` | `bg-panel` | ツールバー・サイドバー・インスペクタ |
| `--surface-canvas` | `bg-canvas` | 一覧キャンバス・コード背景 |
| `--surface-subtle` | `bg-subtle` | インセット面（`PathBar`, `SegmentedControl` トラック, `Input`） |
| `--surface-hover` | `bg-hover` | 行・ボタンのホバー |
| `--surface-popover` | `bg-popover` | ポップオーバー・メニュー・ダイアログ・トースト |
| `--border-subtle` | `border-line` / `bg-line` | 1px ヘアライン |
| `--border-strong` | `border-line-strong` | 強調境界・入力フォーカス |
| `--fg-primary` | `text-fg` | 主要テキスト |
| `--fg-secondary` | `text-fg-secondary` | 補助テキスト（サイズ・日時） |
| `--fg-muted` | `text-fg-muted` | 見出し・列見出し・行番号・テレメトリ |
| `--accent` | `bg-accent` / `text-accent` | カッパー（アクティブピル・選択バー） |
| `--accent-strong` | `text-accent-strong` | アクセント面上の文字・アイコン |
| `--accent-surface` | `bg-accent-surface` | 選択行・アクティブ項目のティント |
| `--danger` | `text-danger` | 破壊的操作・エラー |
| `--status-ok` | `bg-ok` / `text-ok` | 監視中・接続正常 |
| `--shadow-popover` | `shadow-popover` | 浮遊要素の影（グロー禁止） |
| `--brand-mark-shadow` | `[filter:var(--brand-mark-shadow)]` | レール上部のブランドマークの縁取り（ダークのみ白いヘアライン影、ライトは `none`） |

テーマは `<html data-theme="light" | "dark">` で固定でき、属性がなければ OS の `prefers-color-scheme` に追従する。テーマ切替（v0.4.0）は属性の付け外しだけで完結し、CSS の変更は要らない。

### 2.2 寸法

| 変数 | 値 | 用途 |
| --- | --- | --- |
| `--rail-width` | 48px | 左レール |
| `--toolbar-height` | 44px | `PageToolbar` |
| `--telemetry-height` | 26px | `TelemetryBar` |
| `--mac-titlebar-height` / `--mac-traffic-lights-inset` | 32px / 76px | macOS ドラッグストリップ |
| `--row-height` | 32px | 一覧の行 |
| `--sidebar-row-height` | 30px | サイドバー・設定ナビの行 |
| `--radius-canvas` / `--radius-popover` / `--radius-control` | 10 / 8 / 6px | 角丸 |
| `--indicator-width` | 2.5px | アクティブ／選択のカッパー縦バー |
| `--font-size-ui` / `-small` / `-micro` | 13 / 12 / 11.5px | 文字サイズ |

### 2.3 4px グリッド

- 余白・サイズは 4 の倍数（Tailwind の `1 = 4px` スケール）を基本とする。例外は光学補正の 2px（`gap-0.5`）、6px（`mb-1.5`, `pt-1.5`）、ヘアライン 1px、インジケータ 2.5px のみ。
- サイドバー: セクション間 20px（`gap-5`）、見出し下 6px（`mb-1.5`）、行高 30px、行間 2px（`gap-0.5`）。

---

## 3. Primitive カタログ（`components/ui/`）

| 部品 | 用途 |
| --- | --- |
| `AppFrame` | 外枠 + macOS ドラッグストリップ + レール + インセットキャンバス + テレメトリ |
| `PaneGroup` / `Pane` / `PaneHandle` | リサイズ可能な 2〜3 ペイン（`fixed` でピクセル幅維持） |
| `PageToolbar` / `ToolbarDivider` | 44px コマンドヘッダー |
| `PathBar` | インセットカプセル型パンくず（長いパスは `first › … › last N` に折りたたみ。各セグメントは `dropId` / `dropActive` に対応） |
| `Button` / `IconButton` | `primary` / `secondary` / `ghost` / `danger`。`IconButton` は `label`（必須）と `shortcut` をツールチップに出す |
| `SegmentedControl` | 少数の排他選択（List / Grid 等） |
| `Badge` | サイズ・MIME などの小ラベル（`tabular-nums`） |
| `Kbd` | ショートカット表記（`shortcutLabel()` の出力をそのまま渡す） |
| `Input` | 1 行入力（`leading` / `trailing` スロット） |
| `InlineInput` | 一覧の行・タイル内インライン編集入力（初期選択範囲 `selectRange`・Enter/blur 確定・Esc キャンセル） |
| `Popover` / `MenuItem` / `MenuSeparator` / `MenuLabel` | 画面端フリップ・外側クリック／Esc で閉じるポップオーバー |
| `ContextMenu` | 座標指定の右クリックメニュー（画面端フリップ／クランプ・矢印キー移動・外側操作／スクロール／Esc で閉じる） |
| `Dialog` | フォーカストラップ・Esc / Enter 対応のモーダル |
| `DragGhost` | ポインタドラッグ中に追従するフローティングバッジ（操作種別チップ `badge` 対応） |
| `DropOverlay` | ドロップ受け入れ領域を示す破線アクセント枠オーバーレイ |
| `ProgressBar` | 進捗率（`0…1`）を示すスリムなプログレスバー |
| `PropertyList` | 2 カラム整列のメタデータ表 |
| `CodeViewer` | 行番号ガター付きモノスペース表示（折り返しなし・横スクロール） |
| `ToastViewport` | トースト表示枠（ストアは Feature 側で接続） |
| `EmptyState` | 空・読込中・エラー・未提供の各状態 |

---

## 4. 禁止アンチパターン

- **ゼブラストライプ**（行の交互背景色）。行の区別は余白とホバーで行う。
- **グロー効果・ネオン・グラデーション背景**（UI 面。アプリアイコンと `--brand-mark-shadow` は例外）。影は `shadow-popover` のみ。
- **`UPPERCASE` の見出し・字間を広げたラベル**。見出しは Sentence case（`Places`, `Favorites`）。
- **絵文字をラベルやアイコンの代わりに使うこと**。アイコンは `lucide-react` を使う（`lucide-react 1.x` ではブランドアイコンが削除済み）。
- **生のカラー値・Tailwind パレット色を Feature に書くこと**（§1 参照）。
- **選択状態を枠線だけで示すこと**。選択は `bg-accent-surface` + 左端 `--indicator-width` のカッパーバー。キーボードフォーカス枠は未選択行にだけ出す。
- **「Soon」「to be implemented」などの仮表記**。未提供の画面は `EmptyState` で予定バージョンを示し、`v1.0.0` までにすべて置き換える。

---

## 5. タイポグラフィと CJK

- 欧文 `Inter` → `system-ui` → CJK（`Noto Sans CJK JP` / `Hiragino Sans` / `Yu Gothic UI`）の順でフォールバックする（`base.css` の `--font-sans`）。等幅は `JetBrains Mono` 系（`--font-mono`）。
- **数値（サイズ・件数・日時・行番号）には必ず `tabular-nums`** を付け、桁を縦にそろえる。
- 本文 `line-height: 1.45`、`lang="ja"` のときは 1.6。`line-break: strict` で句読点の行頭禁則を守る。
- 長いファイル名は中央省略（`truncateMiddle`）、パスは末尾を優先して見せる（`TelemetryBar` 参照）。日本語ファイル名の途中で不自然に切らない。
- 文字サイズは 3 段階（13 / 12 / 11.5px）に絞り、強調は太さ（`font-medium`）と色（`text-fg` / `text-fg-secondary` / `text-fg-muted`）の階層で表す。

---

## 6. OS 別ウィンドウ装飾

- **Linux / Windows**: OS 標準タイトルバー。`AccountHub` は各ワークスペースの `WorkspaceToolbar` 右端に出す。
- **macOS**: `titleBarStyle: "Overlay"`。`AppFrame` が 32px のドラッグストリップ（`data-tauri-drag-region`、左 76px は信号機の領域）を描き、`AccountHub` はその右端に置く（ツールバー側には出さない）。ストリップ内のボタン自体には `data-tauri-drag-region` を付けない。

---

## 7. アプリアイコン

- 原本は `assets/icon.svg`（"Orbital Lens"）。生成スクリプト `scripts/gen-icon.py` は**ローカル専用**で Git 管理外（`.gitignore`）。手元に無い場合は `PLAN_V1.md` 付録 B を基に下記の調整を加えて再作成する。
- 暗い背景（ダークテーマ・暗い Dock / タスクバー）での視認性のため、アイボリーの粒子はカッパーより大きく（`WHITE_DOT_SCALE`）、角丸の外周に白い柔らかな影（`EDGE_SHADOW_*`）と明るい縁取りを付けている。調整はスクリプト冒頭の定数（`WHITE_DOT_SCALE = 1.6`, `EDGE_SHADOW_OPACITY = 0.5`, `EDGE_SHADOW_BLUR = 12`、縁取りは不透明度 0.42 / 0.16 / 0.14・線幅 5）で行う。
- ラスタ版の再生成手順は `PLAN_V1.md` 付録 B を参照（`rsvg-convert` → `cargo tauri icon`）。レール上部のブランドマークは `ui/public/icon.png`（64px）を使う。

---

## 8. 変更時チェックリスト

- [ ] Feature に生のカラー値・パレット色がない（`rg -n '#[0-9a-fA-F]{3,8}\b|(bg|text|border)-(gray|slate|zinc|neutral|stone|red|orange|amber|blue)-' ui/src/features` が 0 件）
- [ ] 数値に `tabular-nums` が付いている
- [ ] ライト／ダーク両テーマで確認した
- [ ] 空・読込中・エラー状態に `EmptyState` を使っている
- [ ] アイコンだけのボタンは `IconButton` の `label` を設定している
