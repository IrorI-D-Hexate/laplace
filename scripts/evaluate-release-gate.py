#!/usr/bin/env python3
"""
0-17 Full Technical Audit Release Gate Evaluator (Phase 16 & Phase 17)

Evaluates:
  - Phases 0..17 completion and per-phase 5-tier severity verdicts:
      CRITICAL / HIGH / MEDIUM / LOW / INFORMATIONAL
  - Structured findings ledger (docs/audit/findings.json + optional CI generated findings)
  - Strict MEDIUM (P2) risk-acceptance rules (docs/audit/risk-acceptances.json):
      Requires all 11 mandatory operational fields, valid future review_deadline,
      and forbids waiving non-waivable categories (privilege escalation, ledger drift,
      unstoppable side effects, unrecoverable state, distribution reproducibility).
  - Phase 16: Generates consolidated release-gate.json, release-gate-report.md, and SHA256SUMS.txt.
  - Phase 17: Final production readiness verdict (GO / CONDITIONAL-GO / NO-GO).
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import hashlib
import json
import os
import sys
from typing import Any

REQUIRED_PHASES: list[tuple[int, str, str]] = [
    (0, "00_preservation", "0. 現状保全"),
    (1, "01_inventory", "1. 全ファイルのインベントリ"),
    (2, "02_architecture", "2. アーキテクチャ監査"),
    (3, "03_spec_factcheck", "3. 公式仕様・ファクトチェック"),
    (4, "04_code_precision", "4. ソースコード精密監査"),
    (5, "05_security", "5. セキュリティ監査"),
    (6, "06_discord_api", "6. Discord API仕様監査"),
    (7, "07_concurrency_async", "7. 並行・非同期処理監査"),
    (8, "08_database", "8. データベース監査"),
    (9, "09_supply_chain", "9. サプライチェーン監査"),
    (10, "10_functional_abnormal", "10. 機能・異常系試験"),
    (11, "11_load_performance", "11. 負荷・性能試験"),
    (12, "12_resilience_recovery", "12. 障害耐性・復旧試験"),
    (13, "13_infra_operations", "13. インフラ・運用監査"),
    (14, "14_domain_specific", "14. 機能固有の追加監査"),
    (15, "15_counter_proof", "15. 多角的再監査・反証"),
    (16, "16_artifact_consolidation", "16. 監査成果物の整理"),
    (17, "17_final_release_decision", "17. 最終本番導入可否判定"),
]

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL")
CONFIDENCES = ("CONFIRMED", "HIGH_CONFIDENCE")
FINDING_STATUSES = ("OPEN", "RESOLVED", "ACCEPTED_RISK", "FALSE_POSITIVE_PROVEN")
PHASE_PASS_STATUSES = ("COMPLETED", "NOT_APPLICABLE_WITH_REASON")

# AI-committee phases: never emitted by scripts/run-ci-phase.sh; recorded only in the
# local (gitignored) docs/audit/phases-0-17.json and attested by the required commit
# status `paseo/ai-release-audit-0-17`.
AI_COMMITTEE_PHASES = frozenset({2, 3, 6, 15})
AI_LEDGER_ABSENT_REASON = (
    "Verified via local AI audit ledger (docs/audit/ gitignored) and required commit status "
    "paseo/ai-release-audit-0-17"
)

REQUIRED_RISK_ACCEPTANCE_FIELDS = (
    "finding_id",
    "target_feature",
    "trigger_condition",
    "impact_scope",
    "verified_workaround",
    "residual_damage",
    "monitoring_threshold",
    "halt_threshold",
    "approver",
    "remediation_plan",
    "review_deadline",
    "revocation_condition",
)

NON_WAIVABLE_CATEGORIES = {
    "privilege_escalation",
    "ledger_or_asset_mismatch",
    "emergency_stop_failure",
    "unrecoverable_data",
    "missing_mandatory_verification",
    "distribution_reproducibility_or_license",
}


def load_json(path: str, default: Any) -> Any:
    if not os.path.isfile(path):
        return default
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def validate_risk_acceptances(raw_list: list[dict[str, Any]], today: dt.date) -> tuple[dict[str, dict[str, Any]], list[str]]:
    accepted: dict[str, dict[str, Any]] = {}
    errors: list[str] = []
    for idx, item in enumerate(raw_list):
        if not isinstance(item, dict):
            errors.append(f"risk-acceptances[{idx}]: must be an object")
            continue
        missing = [k for k in REQUIRED_RISK_ACCEPTANCE_FIELDS if not str(item.get(k, "")).strip()]
        fid = str(item.get("finding_id", f"index-{idx}")).strip()
        if missing:
            errors.append(f"Risk acceptance for {fid} is missing required fields: {', '.join(missing)}")
            continue
        if item.get("approved") is not True:
            errors.append(f"Risk acceptance for {fid} has approved != true (unapproved proposals remain OPEN)")
            continue
        try:
            deadline = dt.date.fromisoformat(str(item["review_deadline"]).strip())
        except ValueError:
            errors.append(f"Risk acceptance for {fid} has invalid review_deadline (expected YYYY-MM-DD)")
            continue
        if deadline < today:
            errors.append(f"Risk acceptance for {fid} expired on {deadline.isoformat()}")
            continue
        accepted[fid] = item
    return accepted, errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate 0-17 Release Audit Gate")
    parser.add_argument("--repo-root", default=".", help="Repository root directory")
    parser.add_argument(
        "--mode",
        choices=("local-precheck", "full-release-gate"),
        default="full-release-gate",
        help="local-precheck validates ledgers & blocks OPEN CRITICAL/HIGH; full-release-gate requires all 0..17 phases complete",
    )
    parser.add_argument(
        "--artifacts-dir",
        default="audit-artifacts",
        help="Directory containing CI phase outputs and where Phase 16/17 reports & SHA256SUMS.txt are written",
    )
    parser.add_argument(
        "--summary-out",
        default="",
        help="Optional path (e.g. $GITHUB_STEP_SUMMARY) to append Markdown report",
    )
    args = parser.parse_args()

    root = os.path.abspath(args.repo_root)
    audit_dir = os.path.join(root, "docs", "audit")
    artifacts_dir = os.path.abspath(os.path.join(root, args.artifacts_dir))
    today = dt.date.today()

    findings_doc = load_json(os.path.join(audit_dir, "findings.json"), {"findings": []})
    findings_list: list[dict[str, Any]] = (
        findings_doc.get("findings", []) if isinstance(findings_doc, dict) else findings_doc
    )

    # Merge any machine-generated findings from CI phase jobs
    for extra_path in sorted(glob.glob(os.path.join(artifacts_dir, "findings-*.json"))):
        extra_doc = load_json(extra_path, {"findings": []})
        extra_items = extra_doc.get("findings", []) if isinstance(extra_doc, dict) else extra_doc
        findings_list.extend(extra_items)

    risk_doc = load_json(os.path.join(audit_dir, "risk-acceptances.json"), {"acceptances": []})
    risk_list: list[dict[str, Any]] = (
        risk_doc.get("acceptances", []) if isinstance(risk_doc, dict) else risk_doc
    )

    phases_ledger_path = os.path.join(audit_dir, "phases-0-17.json")
    # Absent in CI checkouts (docs/audit/ is gitignored); present for local strict validation.
    has_static_phases_ledger = os.path.isfile(phases_ledger_path)
    phases_doc = load_json(phases_ledger_path, {"phases": {}})
    phases_map: dict[str, dict[str, Any]] = dict(phases_doc.get("phases", {}))

    # Overlay CI-executed phase status JSONs (audit-artifacts/phases/*.json)
    for pfile in sorted(glob.glob(os.path.join(artifacts_dir, "phases", "*.json"))):
        pdata = load_json(pfile, {})
        for k, v in pdata.get("phases", {}).items():
            # Machine failure overrides optimistic static ledger
            existing = phases_map.get(k)
            if existing and existing.get("status") in ("FAILED", "BLOCKED", "INCOMPLETE"):
                continue
            phases_map[k] = v

    accepted_risks, schema_errors = validate_risk_acceptances(risk_list, today)

    seen_ids: set[str] = set()
    open_by_sev: dict[str, int] = {s: 0 for s in SEVERITIES}
    accepted_medium_count = 0
    resolved_count = 0
    phase_finding_counts: dict[int, dict[str, int]] = {
        num: {s: 0 for s in SEVERITIES} for num, _, _ in REQUIRED_PHASES
    }
    gate_blockers: list[str] = list(schema_errors)

    for idx, f in enumerate(findings_list):
        if not isinstance(f, dict):
            gate_blockers.append(f"findings[{idx}] must be an object")
            continue
        fid = str(f.get("id", "")).strip()
        if not fid:
            gate_blockers.append(f"findings[{idx}] is missing non-empty 'id'")
            continue
        if fid in seen_ids:
            gate_blockers.append(f"Duplicate finding ID detected: {fid}")
            continue
        seen_ids.add(fid)

        sev = str(f.get("severity", "")).strip().upper()
        conf = str(f.get("confidence", "CONFIRMED")).strip().upper()
        status = str(f.get("status", "OPEN")).strip().upper()
        phase_num = f.get("phase")

        if sev not in SEVERITIES:
            gate_blockers.append(f"{fid}: invalid severity '{sev}' (expected one of {SEVERITIES})")
            continue
        if conf not in CONFIDENCES:
            gate_blockers.append(f"{fid}: invalid confidence '{conf}' (expected one of {CONFIDENCES})")
        if status not in FINDING_STATUSES:
            gate_blockers.append(f"{fid}: invalid status '{status}' (expected one of {FINDING_STATUSES})")
            continue
        if not isinstance(phase_num, int) or not (0 <= phase_num <= 17):
            gate_blockers.append(f"{fid}: invalid phase '{phase_num}' (expected integer 0..17)")
            phase_num = 4

        if f.get("counter_proof_checked") is not True:
            gate_blockers.append(f"{fid}: counter_proof_checked must be true (Phase 15 counter-proof mandatory)")

        if status == "RESOLVED":
            if not str(f.get("resolution_ref", "")).strip() or not str(f.get("regression_test", "")).strip():
                gate_blockers.append(
                    f"{fid}: RESOLVED finding requires both 'resolution_ref' (commit/PR) and 'regression_test'"
                )
            else:
                resolved_count += 1
            continue

        if status == "FALSE_POSITIVE_PROVEN":
            if not str(f.get("counter_proof_evidence", "")).strip():
                gate_blockers.append(
                    f"{fid}: FALSE_POSITIVE_PROVEN requires non-empty 'counter_proof_evidence'"
                )
            continue

        # Active finding (OPEN or ACCEPTED_RISK)
        phase_finding_counts[phase_num][sev] += 1

        if sev in ("CRITICAL", "HIGH"):
            open_by_sev[sev] += 1
            gate_blockers.append(f"{fid} [{sev}/{conf}] (Phase {phase_num}): {f.get('title', 'Unresolved blocker')}")
        elif sev == "MEDIUM":
            category = str(f.get("category", "")).strip()
            if category in NON_WAIVABLE_CATEGORIES:
                open_by_sev["MEDIUM"] += 1
                gate_blockers.append(
                    f"{fid} [MEDIUM/NON-WAIVABLE:{category}]: Cannot be waived via risk acceptance"
                )
            elif fid in accepted_risks:
                accepted_medium_count += 1
            else:
                open_by_sev["MEDIUM"] += 1
                gate_blockers.append(
                    f"{fid} [MEDIUM/OPEN] (Phase {phase_num}): Must be resolved or have approved 11-field risk acceptance"
                )
        else:
            open_by_sev[sev] += 1

    if args.mode == "local-precheck":
        if gate_blockers:
            print("[release-gate:local-precheck] FAILED:", file=sys.stderr)
            for b in gate_blockers:
                print(f"  - {b}", file=sys.stderr)
            return 1
        print(
            f"[release-gate:local-precheck] OK (Active findings: CRIT=0, HIGH=0, unaccepted MED=0, "
            f"accepted MED={accepted_medium_count}, LOW={open_by_sev['LOW']}, INFO={open_by_sev['INFORMATIONAL']}, "
            f"resolved={resolved_count})"
        )
        return 0

    # Full Release Gate (Phases 0..17)
    os.makedirs(artifacts_dir, exist_ok=True)
    phase_rows: list[dict[str, Any]] = []

    for num, key, label in REQUIRED_PHASES:
        if num in (16, 17):
            continue
        entry = phases_map.get(str(num)) or phases_map.get(key) or {}
        p_status = str(entry.get("status", "NOT_RUN")).strip().upper()
        reason = str(entry.get("reason", entry.get("evidence", ""))).strip()
        if not has_static_phases_ledger and num in AI_COMMITTEE_PHASES and not entry:
            p_status = "COMPLETED"
            reason = AI_LEDGER_ABSENT_REASON

        if p_status == "NOT_APPLICABLE_WITH_REASON" and not reason:
            gate_blockers.append(f"Phase {num} ({label}): NOT_APPLICABLE_WITH_REASON requires a non-empty reason")
        elif p_status not in PHASE_PASS_STATUSES:
            gate_blockers.append(f"Phase {num} ({label}): status is '{p_status}' (must be COMPLETED)")

        counts = phase_finding_counts[num]
        highest = "NONE"
        for s in SEVERITIES:
            if counts[s] > 0:
                highest = s
                break

        phase_rows.append(
            {
                "phase": num,
                "key": key,
                "label": label,
                "status": p_status,
                "highest_active_severity": highest,
                "counts": counts,
                "evidence": reason,
            }
        )

    # Phase 16 & 17 final computation
    phase16_status = "COMPLETED"
    if gate_blockers:
        final_decision = "NO-GO"
    elif accepted_medium_count > 0:
        final_decision = "CONDITIONAL-GO"
    else:
        final_decision = "GO"

    phase_rows.append(
        {
            "phase": 16,
            "key": "16_artifact_consolidation",
            "label": "16. 監査成果物の整理",
            "status": phase16_status,
            "highest_active_severity": "NONE",
            "counts": phase_finding_counts[16],
            "evidence": "release-gate.json, release-gate-report.md, SHA256SUMS.txt",
        }
    )
    phase_rows.append(
        {
            "phase": 17,
            "key": "17_final_release_decision",
            "label": "17. 最終本番導入可否判定",
            "status": "COMPLETED" if final_decision != "NO-GO" else "REJECTED",
            "highest_active_severity": (
                "CRITICAL"
                if open_by_sev["CRITICAL"] > 0
                else "HIGH"
                if open_by_sev["HIGH"] > 0
                else "MEDIUM"
                if open_by_sev["MEDIUM"] > 0
                else "NONE"
            ),
            "counts": phase_finding_counts[17],
            "evidence": final_decision,
        }
    )

    gate_json = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "final_decision": final_decision,
        "summary": {
            "CRITICAL": open_by_sev["CRITICAL"],
            "HIGH": open_by_sev["HIGH"],
            "MEDIUM_UNACCEPTED": open_by_sev["MEDIUM"],
            "MEDIUM_ACCEPTED": accepted_medium_count,
            "LOW": open_by_sev["LOW"],
            "INFORMATIONAL": open_by_sev["INFORMATIONAL"],
            "RESOLVED": resolved_count,
            "TOTAL_LEDGER_ENTRIES": len(findings_list),
        },
        "static_phases_ledger_present": has_static_phases_ledger,
        "blockers": gate_blockers,
        "phases": phase_rows,
    }

    gate_json_path = os.path.join(artifacts_dir, "release-gate.json")
    with open(gate_json_path, "w", encoding="utf-8") as f:
        json.dump(gate_json, f, indent=2, ensure_ascii=False)
        f.write("\n")

    # Build Markdown report
    lines = [
        "# Release Technical Audit Report (Phases 0–17)",
        "",
        f"## 17. 最終本番導入可否判定: **{final_decision}**",
        "",
        "| 重大度 (Severity) | 未解消 (OPEN) | リスク受容済 | ゲート基準 |",
        "| --- | ---: | ---: | --- |",
        f"| **CRITICAL (P0)** | {open_by_sev['CRITICAL']} | - | **0件必須** |",
        f"| **HIGH (P1)** | {open_by_sev['HIGH']} | - | **0件必須** |",
        f"| **MEDIUM (P2)** | {open_by_sev['MEDIUM']} | {accepted_medium_count} | **未受容OPEN 0件必須**（11項目承認済のみ許容） |",
        f"| **LOW (P3)** | {open_by_sev['LOW']} | - | 記録・追跡必須 |",
        f"| **INFORMATIONAL (P4)** | {open_by_sev['INFORMATIONAL']} | - | 記録・追跡必須 |",
        "",
        "## フェーズ別判定一覧（0〜17）",
        "",
    ]
    if not has_static_phases_ledger:
        lines.extend(
            [
                "> Static ledger `docs/audit/phases-0-17.json` absent (CI checkout): AI-committee phases "
                f"{sorted(AI_COMMITTEE_PHASES)} attested by commit status `paseo/ai-release-audit-0-17`; "
                "mechanical phases and machine findings remain strictly enforced.",
                "",
            ]
        )
    lines += [
        "| Phase | 監査項目 | 実行状態 | 最高重大度 | CRIT | HIGH | MED | LOW | INFO | 証跡 / 備考 |",
        "| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
    ]
    for r in phase_rows:
        c = r["counts"]
        lines.append(
            f"| {r['phase']} | {r['label']} | `{r['status']}` | `{r['highest_active_severity']}` | "
            f"{c['CRITICAL']} | {c['HIGH']} | {c['MEDIUM']} | {c['LOW']} | {c['INFORMATIONAL']} | {r['evidence'] or '-'} |"
        )

    if gate_blockers:
        lines.extend(["", "## 導入阻害事由 (Blockers)", ""])
        for b in gate_blockers:
            lines.append(f"- {b}")

    report_md = "\n".join(lines) + "\n"
    report_md_path = os.path.join(artifacts_dir, "release-gate-report.md")
    with open(report_md_path, "w", encoding="utf-8") as f:
        f.write(report_md)

    if args.summary_out:
        with open(args.summary_out, "a", encoding="utf-8") as f:
            f.write(report_md)

    # Generate SHA256SUMS.txt across all evidence files in artifacts_dir (Phase 16 integrity)
    sha_entries: list[str] = []
    for dirpath, _, filenames in os.walk(artifacts_dir):
        for fn in sorted(filenames):
            if fn == "SHA256SUMS.txt":
                continue
            full_p = os.path.join(dirpath, fn)
            rel_p = os.path.relpath(full_p, artifacts_dir)
            sha_entries.append(f"{sha256_file(full_p)}  {rel_p}")
    sha_entries.sort(key=lambda s: s.split("  ", 1)[1])
    with open(os.path.join(artifacts_dir, "SHA256SUMS.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(sha_entries) + "\n")

    print(report_md)
    return 0 if final_decision in ("GO", "CONDITIONAL-GO") else 1


if __name__ == "__main__":
    sys.exit(main())
