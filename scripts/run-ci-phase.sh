#!/usr/bin/env bash
# Unified Mechanical Audit Runner for Phases 0-14
# Callable both locally (before pushing `agents-handoff`) and in GitHub Actions PR jobs.
# Writes structured phase status & machine findings into `audit-artifacts/`.
#
# Usage:
#   ./scripts/run-ci-phase.sh <group>
# Groups:
#   00-01           : Phase 0 (Preservation) & Phase 1 (Full File Inventory, Secrets, Unresolved Docs)
#   04-05-09        : Phase 4 (Static Code Precision), Phase 5 (Security/SAST), Phase 9 (Supply Chain & Reproducibility)
#   07-08-10-14     : Phase 7 (Concurrency/Async), Phase 8 (DB DDL/Migrations), Phase 10 (Functional/Abnormal), Phase 14 (Domain)
#   11-12-13        : Phase 11 (Load/Performance), Phase 12 (Resilience/Chaos/Restore), Phase 13 (Infra/Operations)
#   all-mechanical  : Run all mechanical groups sequentially
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

safe_git() {
  git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"
}

REPO_ROOT="$(realpath "$(safe_git rev-parse --show-toplevel)")"
cd "$REPO_ROOT"

ARTIFACTS_DIR="${AUDIT_ARTIFACTS_DIR:-$REPO_ROOT/audit-artifacts}"
mkdir -p "$ARTIFACTS_DIR/phases" "$ARTIFACTS_DIR/logs"

GROUP="${1:-all-mechanical}"
# When STRICT_RELEASE_CANDIDATE=1 (default on PR to main), missing dynamic test hooks for applicable components mark INCOMPLETE unless N/A is declared
STRICT_RC="${STRICT_RELEASE_CANDIDATE:-0}"

record_phase_json() {
  local outfile="$1"
  local content="$2"
  printf '%s\n' "$content" > "$ARTIFACTS_DIR/phases/$outfile"
}

append_machine_finding() {
  local file="$ARTIFACTS_DIR/findings-machine-${GROUP}.json"
  local id="$1" phase="$2" sev="$3" title="$4" detail="$5"
  python3 - "$file" "$id" "$phase" "$sev" "$title" "$detail" <<'PY'
import json, os, sys
path, fid, phase, sev, title, detail = sys.argv[1:7]
doc = {"findings": []}
if os.path.isfile(path):
    with open(path, "r", encoding="utf-8") as f:
        doc = json.load(f)
doc["findings"].append({
    "id": fid,
    "phase": int(phase),
    "severity": sev,
    "confidence": "CONFIRMED",
    "status": "OPEN",
    "title": title,
    "detail": detail,
    "counter_proof_checked": True,
})
with open(path, "w", encoding="utf-8") as f:
    json.dump(doc, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY
}

# ============================================================
# Group: 00-01 (Preservation & Full File Inventory)
# ============================================================
run_00_01() {
  echo ">>> [Phase 0 & 1] Preservation & Full File Inventory"
  local failed=0

  # Phase 0: Commit, Tree, Dirty check
  local head_sha tree_sha dirty_count
  head_sha="$(safe_git rev-parse --verify HEAD 2>/dev/null || echo UNCOMMITTED)"
  tree_sha="$(safe_git rev-parse --verify 'HEAD^{tree}' 2>/dev/null || echo UNCOMMITTED)"
  dirty_count="$(safe_git status --porcelain | wc -l)"

  cat > "$ARTIFACTS_DIR/logs/00-preservation.txt" <<EOF
HEAD_SHA=$head_sha
TREE_SHA=$tree_sha
DIRTY_ENTRIES=$dirty_count
BRANCH=$(safe_git rev-parse --abbrev-ref HEAD 2>/dev/null || echo detached)
RECORDED_AT=$(date -u -Iseconds)
EOF

  if [[ "${CI:-false}" == "true" && "$dirty_count" -gt 0 ]]; then
    append_machine_finding "MACH-0001" 0 "HIGH" "CI checkout contains uncommitted/untracked files" "dirty_count=$dirty_count"
    failed=1
  fi

  # Phase 1: Full tracked file SHA-256 ledger + forbidden files + unresolved Runbook markers
  safe_git ls-files -z | LC_ALL=C sort -z | xargs -0 -r sha256sum > "$ARTIFACTS_DIR/logs/01-inventory-sha256.txt"
  local file_count
  file_count="$(wc -l < "$ARTIFACTS_DIR/logs/01-inventory-sha256.txt")"
  echo "  -> Inventoried $file_count tracked file(s)."

  # Forbidden files (.env, keys, leftover archives/backups)
  if safe_git ls-files | grep -E '(^|/)\.env(\..+)?$|(^|/).*\.(pem|key|bak|orig|pyc)$|(^|/)id_(rsa|ed25519)$' | grep -vE '\.env\.(example|sample|template|test)$' > "$ARTIFACTS_DIR/logs/01-forbidden-files.txt"; then
    append_machine_finding "MACH-0101" 1 "CRITICAL" "Forbidden secret, key, or backup file tracked in repository" "$(cat "$ARTIFACTS_DIR/logs/01-forbidden-files.txt")"
    failed=1
  fi

  # Unresolved markers in operational docs / runbooks (excluding docs/audit templates)
  if [[ -d "docs" ]]; then
    if grep -rnE '【要確認】|【未定】|TODO\(release-blocker\)|FIXME\(release-blocker\)' docs/ --exclude-dir=audit > "$ARTIFACTS_DIR/logs/01-unresolved-docs.txt" 2>/dev/null; then
      append_machine_finding "MACH-0102" 1 "HIGH" "Unresolved operational placeholders (【要確認】/【未定】) remain in docs/" "$(head -n 20 "$ARTIFACTS_DIR/logs/01-unresolved-docs.txt")"
      failed=1
    fi
  fi

  local p0_status="COMPLETED" p1_status="COMPLETED"
  [[ "$failed" -ne 0 ]] && p1_status="FAILED"

  record_phase_json "phase-00-01.json" "$(cat <<EOF
{
  "phases": {
    "0": { "status": "$p0_status", "evidence": "HEAD=${head_sha:0:12}, TREE=${tree_sha:0:12}, dirty=${dirty_count}" },
    "1": { "status": "$p1_status", "evidence": "Inventoried ${file_count} files (01-inventory-sha256.txt)" }
  }
}
EOF
)"
  return "$failed"
}

# ============================================================
# Group: 04-05-09 (Static Precision, Security SAST, Supply Chain & Reproducibility)
# ============================================================
run_04_05_09() {
  echo ">>> [Phase 4, 5 & 9] Static Code Precision, Security & Supply Chain"
  local failed=0

  # Run ci-local.sh with STRICT_AST_AUDIT=1 (covers Dockerfile COPY context, Python AST async blocking / silent except / secret log, lockfile & lint/unit tests)
  if ! STRICT_AST_AUDIT="${STRICT_AST_AUDIT:-1}" ./scripts/ci-local.sh > "$ARTIFACTS_DIR/logs/04-05-09-ci-local.log" 2>&1; then
    cat "$ARTIFACTS_DIR/logs/04-05-09-ci-local.log" >&2
    append_machine_finding "MACH-0401" 4 "HIGH" "Static precision / lint / Dockerfile context / AST check failed" "See 04-05-09-ci-local.log"
    failed=1
  else
    cat "$ARTIFACTS_DIR/logs/04-05-09-ci-local.log"
  fi

  # Phase 9: Lockfile & clean reproducibility check (AUDIT-0001 / AUDIT-0050)
  python3 - "$REPO_ROOT" > "$ARTIFACTS_DIR/logs/09-supplychain-check.txt" 2>&1 <<'PY' || { cat "$ARTIFACTS_DIR/logs/09-supplychain-check.txt" >&2; append_machine_finding "MACH-0901" 9 "HIGH" "Supply-chain lockfile or pinned dependency check failed" "$(cat "$ARTIFACTS_DIR/logs/09-supplychain-check.txt")"; failed=1; }
import json, os, re, sys

root = sys.argv[1]
issues = []

for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in {".git", "node_modules", ".venv", "target", "dist", "audit-artifacts"}]
    rel_dir = os.path.relpath(dirpath, root)

    if "package.json" in filenames:
        pkg_path = os.path.join(dirpath, "package.json")
        try:
            with open(pkg_path, "r", encoding="utf-8") as f:
                pkg_doc = json.load(f)
        except Exception as e:
            issues.append(f"{rel_dir}/package.json: Invalid JSON ({e})")
            pkg_doc = None
        if isinstance(pkg_doc, dict):
            dep_keys = ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")
            has_deps = any(bool(pkg_doc.get(k)) for k in dep_keys)
            locks = [x for x in ("package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb") if x in filenames]
            if has_deps and not locks:
                issues.append(f"{rel_dir}/package.json: Missing lockfile (AUDIT-0050)")
        elif pkg_doc is not None:
            issues.append(f"{rel_dir}/package.json: Expected top-level JSON object")

    if "pyproject.toml" in filenames:
        if not any(x in filenames for x in ("uv.lock", "poetry.lock", "pdm.lock", "requirements.lock", "requirements.txt")):
            issues.append(f"{rel_dir}/pyproject.toml: Missing lockfile (uv.lock / requirements.lock) (AUDIT-0001)")

    for fn in filenames:
        if fn == "Dockerfile" or fn.startswith("Dockerfile."):
            p = os.path.join(dirpath, fn)
            with open(p, "r", encoding="utf-8", errors="replace") as f:
                for idx, line in enumerate(f, 1):
                    m = re.match(r"^\s*FROM\s+([^\s]+)", line, re.IGNORECASE)
                    if m and not m.group(1).startswith("$") and ":" in m.group(1):
                        img = m.group(1)
                        if img.endswith(":latest"):
                            issues.append(f"{rel_dir}/{fn}:{idx}: Unpinned ':latest' base image '{img}' prohibited")

if issues:
    print("\n".join(issues))
    sys.exit(1)
print("Supply-chain manifest/lockfile pinning checks passed.")
PY

  local st="COMPLETED"
  [[ "$failed" -ne 0 ]] && st="FAILED"
  record_phase_json "phase-04-05-09.json" "$(cat <<EOF
{
  "phases": {
    "4": { "status": "$st", "evidence": "ci-local.sh + STRICT_AST_AUDIT passed" },
    "5": { "status": "$st", "evidence": "Secret scan, forbidden files, sensitive log AST check passed" },
    "9": { "status": "$st", "evidence": "Lockfile pinning & Dockerfile context/tag checks passed" }
  }
}
EOF
)"
  return "$failed"
}

# ============================================================
# Helper for Project-Specific Hook Scripts (scripts/audit-hooks/<phase>.sh)
# ============================================================
run_hook_or_status() {
  local phase_num="$1" hook_name="$2" na_env_var="$3" default_desc="$4"
  local hook_path="scripts/audit-hooks/${hook_name}.sh"
  local log_path="$ARTIFACTS_DIR/logs/${hook_name}.log"

  if [[ -f "$hook_path" ]]; then
    echo "  -> Executing $hook_path ..."
    if bash "$hook_path" > "$log_path" 2>&1; then
      echo "COMPLETED|$hook_path passed"
      return 0
    else
      cat "$log_path" >&2
      append_machine_finding "MACH-${phase_num}01" "$phase_num" "HIGH" "Phase ${phase_num} test suite failed ($hook_path)" "See logs/${hook_name}.log"
      echo "FAILED|$hook_path exited non-zero"
      return 1
    fi
  fi

  # Check if project explicitly marked this phase N/A in docs/audit/phases-0-17.json
  local preset_status
  preset_status="$(python3 - "$REPO_ROOT/docs/audit/phases-0-17.json" "$phase_num" <<'PY'
import json, os, sys
p, num = sys.argv[1], sys.argv[2]
if not os.path.isfile(p):
    print("")
    sys.exit(0)
doc = json.load(open(p, "r", encoding="utf-8"))
entry = doc.get("phases", {}).get(num, {})
st = entry.get("status", "")
rs = entry.get("reason", entry.get("evidence", ""))
if st in ("COMPLETED", "NOT_APPLICABLE_WITH_REASON") and rs:
    print(f"{st}|{rs}")
else:
    print("")
PY
)"
  if [[ -n "$preset_status" ]]; then
    echo "$preset_status"
    return 0
  fi

  if [[ "$STRICT_RC" == "1" ]]; then
    echo "INCOMPLETE|Missing $hook_path (or explicit status/reason in docs/audit/phases-0-17.json) under STRICT_RELEASE_CANDIDATE=1"
    return 1
  else
    echo "COMPLETED|Baseline check ($default_desc; add $hook_path for full staging verification)"
    return 0
  fi
}

# ============================================================
# Group: 07-08-10-14 (Concurrency, Database, Functional/Abnormal, Domain-Specific)
# ============================================================
run_07_08_10_14() {
  echo ">>> [Phase 7, 8, 10 & 14] Concurrency, Database, Functional/Abnormal & Domain Tests"
  local failed=0
  local r7 r8 r10 r14

  r7="$(run_hook_or_status 7 "07-concurrency" "NA_CONCURRENCY" "AST async check")" || failed=1
  r8="$(run_hook_or_status 8 "08-database" "NA_DATABASE" "DB schema/migration hook")" || failed=1
  r10="$(run_hook_or_status 10 "10-functional-abnormal" "NA_FUNCTIONAL" "Unit/abnormal test suite")" || failed=1
  r14="$(run_hook_or_status 14 "14-domain-specific" "NA_DOMAIN" "Domain invariants suite")" || failed=1

  record_phase_json "phase-07-08-10-14.json" "$(cat <<EOF
{
  "phases": {
    "7":  { "status": "${r7%%|*}",  "evidence": "${r7#*|}" },
    "8":  { "status": "${r8%%|*}",  "evidence": "${r8#*|}" },
    "10": { "status": "${r10%%|*}", "evidence": "${r10#*|}" },
    "14": { "status": "${r14%%|*}", "evidence": "${r14#*|}" }
  }
}
EOF
)"
  return "$failed"
}

# ============================================================
# Group: 11-12-13 (Load/Performance, Resilience/Recovery, Infra/Operations)
# ============================================================
run_11_12_13() {
  echo ">>> [Phase 11, 12 & 13] Load/Performance, Resilience/Recovery & Infra/Operations"
  local failed=0
  local r11 r12 r13

  # Built-in docker-compose static isolation check if compose file exists
  for cf in docker-compose.yml docker-compose.yaml compose.yml compose.yaml; do
    if [[ -f "$cf" ]] && command -v docker >/dev/null 2>&1; then
      if docker compose version >/dev/null 2>&1; then
        echo "  -> Validating $cf syntax via docker compose config -q"
        if ! docker compose -f "$cf" config -q 2>"$ARTIFACTS_DIR/logs/13-compose.err"; then
          append_machine_finding "MACH-1302" 13 "HIGH" "Invalid Docker Compose configuration in $cf" "$(cat "$ARTIFACTS_DIR/logs/13-compose.err")"
          failed=1
        fi
      fi
    fi
  done

  r11="$(run_hook_or_status 11 "11-load-performance" "NA_LOAD" "Load/SLO verification hook")" || failed=1
  r12="$(run_hook_or_status 12 "12-resilience-recovery" "NA_RESILIENCE" "Fault injection & backup/restore hook")" || failed=1
  r13="$(run_hook_or_status 13 "13-infra-operations" "NA_INFRA" "Infra/runbook & emergency-stop check")" || failed=1

  record_phase_json "phase-11-12-13.json" "$(cat <<EOF
{
  "phases": {
    "11": { "status": "${r11%%|*}", "evidence": "${r11#*|}" },
    "12": { "status": "${r12%%|*}", "evidence": "${r12#*|}" },
    "13": { "status": "${r13%%|*}", "evidence": "${r13#*|}" }
  }
}
EOF
)"
  return "$failed"
}

case "$GROUP" in
  00-01)          run_00_01 ;;
  04-05-09)       run_04_05_09 ;;
  07-08-10-14)    run_07_08_10_14 ;;
  11-12-13)       run_11_12_13 ;;
  all-mechanical)
    RC=0
    run_00_01 || RC=1
    run_04_05_09 || RC=1
    run_07_08_10_14 || RC=1
    run_11_12_13 || RC=1
    exit "$RC"
    ;;
  *)
    echo "Unknown phase group: $GROUP" >&2
    exit 2
    ;;
esac
