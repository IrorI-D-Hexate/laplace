# Project-Specific Dynamic Audit Hooks (`scripts/audit-hooks/`)

`scripts/run-ci-phase.sh` は以下のファイルが存在する場合に自動実行し、各フェーズ（7, 8, 10, 11, 12, 13, 14）の実環境結合試験証跡として `audit-artifacts/phases/` に記録します。

| フックファイルパス | 対応フェーズ | 実装すべき検証内容の例 |
| --- | --- | --- |
| `scripts/audit-hooks/07-concurrency.sh` | **7. 並行・非同期処理監査** | 同一業務操作IDでの同時送金・同時購入・締切直前の駆け込み競合テスト、イベントループ遅延 < 100ms 検証 |
| `scripts/audit-hooks/08-database.sh` | **8. データベース監査** | 空の同版 PostgreSQL に対する DDL / マイグレーション `up -> down -> up` 往復、CHECK/UNIQUE 制約、最小 `GRANT` 検証 |
| `scripts/audit-hooks/10-functional-abnormal.sh` | **10. 機能・異常系試験** | 権限失効直後の確定拒否、残高不足、DB確定直後の返信エラー時に支払済み権利を誤剥奪しないことの検証 |
| `scripts/audit-hooks/11-load-performance.sh` | **11. 負荷・性能試験** | コンテナ CPU/メモリ上限下での `k6` / `locust` / 合成イベント負荷、p95/p99 SLO、DBプール枯渇 0、個人別残高と伝票の検算 |
| `scripts/audit-hooks/12-resilience-recovery.sh` | **12. 障害耐性・復旧試験** | DB/Redis 一時停止（`docker pause`）、DB と Redis の異時点バックアップ復元時の二重計上 0 ＆ 退会/削除/失効の再適用検証 |
| `scripts/audit-hooks/13-infra-operations.sh` | **13. インフラ・運用監査** | 緊急停止（Kill Switch）中の先行処理による上書き解除防止、停止担当者・通知先未設定時の起動拒否、内部ネットワーク遮断検証 |
| `scripts/audit-hooks/14-domain-specific.sh` | **14. 機能固有の追加監査** | 確認画面の注文版・同意価格と実控除額の一致、既存保有ロールの由来保護、UTC/JST 期間境界の集計一致検証 |

> **注意**: 本番候補の最終審査（`STRICT_RELEASE_CANDIDATE=1`）では、該当フックが存在せず `docs/audit/phases-0-17.json` にも `NOT_APPLICABLE_WITH_REASON`（非該当理由）が記載されていないフェーズは `INCOMPLETE` と判定され、Phase 17 で自動的に `NO-GO` となります（刺激条件のない見せかけ合格の防止）。
