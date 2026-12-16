#!/usr/bin/env bash
# Reusable Local CI script for Paseo Orchestration (Aligned with 0-17 Release Audit Standards)
# Early-stage pre-commit checks covering:
#   - Phase 0 & 1 : Worktree preservation, forbidden secrets/env/leftover archives check
#   - Phase 4 & 5 & 7 : Static precision AST scan (async event-loop blocking, silent exception swallowing, secret logging)
#   - Phase 9     : Dockerfile COPY context integrity (AUDIT-0001 prevention) & lockfile consistency
#   - Phase 4 & 10: Multi-language auto-detection (root + monorepo subdirs: Rust, Python, Node/TS) & unit tests
#   - Phase 16/17 : Release-gate ledger validation if docs/audit/findings.json is present
#   - Host Stamp  : Tamper-proof snapshot stamp in ~/.local/state/paseo-hooks/stamps/
set -euo pipefail

export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

safe_git() {
  git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"
}

REPO_TOP="$(safe_git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "$REPO_TOP" ]]; then
  echo "[ci-local] ERROR: Git リポジトリ内で実行してください。" >&2
  exit 1
fi
REPO_ROOT="$(realpath "$REPO_TOP")"
cd "$REPO_ROOT"

echo "============================================================"
echo "[ci-local] Target repository: $REPO_ROOT"
echo "============================================================"

compute_worktree_snapshot_hash() {
  local base_tree head_oid
  if safe_git rev-parse --verify HEAD >/dev/null 2>&1; then
    base_tree="HEAD"
    head_oid="$(safe_git rev-parse --verify HEAD)"
  else
    base_tree="4b825dc642cb6eb9a060e54bf8d69288fbee4904"
    head_oid="EMPTY"
  fi

  {
    printf 'BASE:%s\n' "$head_oid"
    {
      safe_git diff --name-only -z "$base_tree"
      safe_git ls-files --others --exclude-standard -z
    } | LC_ALL=C sort -zu | while IFS= read -r -d '' path; do
      [[ -z "$path" ]] && continue
      if [[ -L "$path" ]]; then
        printf 'LINK\t%s\t%s\n' "$path" "$(readlink "$path")"
      elif [[ -f "$path" ]]; then
        local mode="644"
        [[ -x "$path" ]] && mode="755"
        local fhash
        fhash="$(sha256sum -- "$path" | cut -d' ' -f1)"
        printf 'FILE\t%s\t%s\t%s\n' "$mode" "$path" "$fhash"
      elif [[ ! -e "$path" ]]; then
        printf 'DELETED\t%s\n' "$path"
      fi
    done
  } | sha256sum | cut -d' ' -f1
}

# ------------------------------------------------------------
# [1/6] Phase 0 & 1: Inventory, Forbidden Files, Leftover Artifacts & Secrets
# ------------------------------------------------------------
echo "[1/6] Phase 0-1: Checking inventory, forbidden files, leftover archives, and secrets..."

CANDIDATE_FILES="$(
  {
    safe_git ls-files
    safe_git ls-files --others --exclude-standard
  } | LC_ALL=C sort -u
)"

FORBIDDEN_HIT=0
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  [[ ! -e "$f" && ! -L "$f" ]] && continue
  case "$f" in
    *.env.example|*.env.sample|*.env.template|*.env.test)
      ;;
    .env|*/.env|.env.*|*/.env.*|*.pem|*.key|id_rsa|*/id_rsa|id_ed25519|*/id_ed25519)
      echo "  [CRITICAL] Forbidden secret/env file detected: $f" >&2
      FORBIDDEN_HIT=1
      ;;
    *.bak|*.orig|*~|*.pyc)
      echo "  [HIGH] Leftover backup/bytecode artifact detected (INC-02/03 prevention): $f" >&2
      FORBIDDEN_HIT=1
      ;;
    *.zip|*.tar.gz|*.tgz)
      if [[ "${ALLOW_ARCHIVE_FILES:-0}" != "1" ]]; then
        echo "  [HIGH] Unapproved archive file in repository (set ALLOW_ARCHIVE_FILES=1 if intentional): $f" >&2
        FORBIDDEN_HIT=1
      fi
      ;;
  esac
done <<< "$CANDIDATE_FILES"

if [[ "$FORBIDDEN_HIT" -ne 0 ]]; then
  echo "[ci-local] FAILED: 機密ファイルまたは未承認の残骸・アーカイブファイルが含まれています。" >&2
  exit 1
fi

BASE_REF="4b825dc642cb6eb9a060e54bf8d69288fbee4904"
safe_git rev-parse --verify HEAD >/dev/null 2>&1 && BASE_REF="HEAD"
CHANGED_FILES="$(
  {
    safe_git diff --name-only "$BASE_REF"
    safe_git ls-files --others --exclude-standard
  } | LC_ALL=C sort -u
)"

if command -v gitleaks >/dev/null 2>&1; then
  echo "  -> Running gitleaks..."
  gitleaks dir "$REPO_ROOT" --no-banner
else
  SECRET_PATTERN='(-----BEGIN (RSA |EC |OPENSSH |PRIVATE )?PRIVATE KEY-----|sk-ant-[a-zA-Z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{20,}|[MN][A-Za-z\d]{23,}\.[\w-]{6}\.[\w-]{27,})'
  while IFS= read -r cf; do
    [[ -z "$cf" || ! -f "$cf" ]] && continue
    if grep -Iq . "$cf" 2>/dev/null; then
      if grep -nE "$SECRET_PATTERN" "$cf" >&2; then
        echo "  [CRITICAL] Potential hardcoded secret/token detected in: $cf" >&2
        exit 1
      fi
    fi
  done <<< "$CHANGED_FILES"
fi

# ------------------------------------------------------------
# [2/6] Phase 9: Dockerfile Build-Context & Hardening Static Check (AUDIT-0001)
# ------------------------------------------------------------
echo "[2/6] Phase 9: Verifying Dockerfile COPY paths and container hygiene..."
python3 - "$REPO_ROOT" <<'PY'
import os, re, shlex, sys

root = sys.argv[1]
dockerfiles = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in {".git", "node_modules", ".venv", "target", "dist"}]
    for fn in filenames:
        if fn == "Dockerfile" or fn.startswith("Dockerfile.") or fn.endswith(".Dockerfile"):
            dockerfiles.append(os.path.join(dirpath, fn))

errors = 0
for df in sorted(dockerfiles):
    rel_df = os.path.relpath(df, root)
    ctx_dir = os.path.dirname(df)
    # Check both dockerfile dir and repo root as candidate contexts; flag only if missing in BOTH
    with open(df, "r", encoding="utf-8", errors="replace") as f:
        lines = f.readlines()
    buf = ""
    for lineno, raw in enumerate(lines, 1):
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.endswith("\\"):
            buf += stripped[:-1] + " "
            continue
        stmt = (buf + stripped).strip()
        buf = ""
        m = re.match(r"^COPY\s+(.*)$", stmt, re.IGNORECASE)
        if not m:
            continue
        rest = m.group(1)
        try:
            tokens = shlex.split(rest)
        except ValueError:
            continue
        has_from = any(t.startswith("--from=") for t in tokens)
        if has_from:
            continue
        args = [t for t in tokens if not t.startswith("--")]
        if len(args) < 2:
            continue
        sources = args[:-1]
        for src in sources:
            if any(ch in src for ch in ("*", "?", "[", "$")):
                continue
            src_norm = src.lstrip("/")
            if not (os.path.exists(os.path.join(ctx_dir, src_norm)) or os.path.exists(os.path.join(root, src_norm))):
                print(f"  [HIGH] {rel_df}:{lineno}: COPY source '{src}' not found in dockerfile dir or repo root (AUDIT-0001)", file=sys.stderr)
                errors += 1

if errors:
    sys.exit(1)
PY

# ------------------------------------------------------------
# [3/6] Phase 4, 5, 7: Precision Static AST Audit (Async blocking, silent except, secret logging)
# ------------------------------------------------------------
echo "[3/6] Phase 4-5-7: Running static AST precision checks on changed Python files..."
python3 - "$REPO_ROOT" "${STRICT_AST_AUDIT:-0}" <<'PY'
import ast, os, subprocess, sys

root = sys.argv[1]
strict = sys.argv[2] == "1"

def git_lines(args):
    r = subprocess.run(
        ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", *args],
        cwd=root, capture_output=True, text=True
    )
    return [x for x in r.stdout.splitlines() if x]

has_head = subprocess.run(
    ["git", "-c", "core.hooksPath=/dev/null", "rev-parse", "--verify", "HEAD"],
    cwd=root, capture_output=True
).returncode == 0
base = "HEAD" if has_head else "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
changed = sorted(set(git_lines(["diff", "--name-only", base]) + git_lines(["ls-files", "--others", "--exclude-standard"])))
py_files = [f for f in changed if f.endswith(".py") and os.path.isfile(os.path.join(root, f)) and not f.startswith("tests/")]

BLOCKING_CALLS = {
    "time.sleep", "requests.get", "requests.post", "requests.put", "requests.delete",
    "requests.request", "urllib.request.urlopen", "subprocess.run", "subprocess.call",
    "subprocess.check_output", "subprocess.check_call",
}
SENSITIVE_NAMES = {"password", "passwd", "secret", "token", "api_key", "apikey", "database_url", "authorization", "client_secret"}

warnings = []
criticals = []

def dotted_name(node):
    parts = []
    cur = node
    while isinstance(cur, ast.Attribute):
        parts.append(cur.attr)
        cur = cur.value
    if isinstance(cur, ast.Name):
        parts.append(cur.id)
        return ".".join(reversed(parts))
    return ""

for rel in py_files:
    full = os.path.join(root, rel)
    try:
        src = open(full, "r", encoding="utf-8").read()
        tree = ast.parse(src, filename=rel)
    except SyntaxError as e:
        criticals.append(f"  [CRITICAL] {rel}:{e.lineno}: Python SyntaxError: {e.msg}")
        continue

    class Visitor(ast.NodeVisitor):
        def __init__(self):
            self.in_async = 0

        def visit_AsyncFunctionDef(self, node):
            self.in_async += 1
            self.generic_visit(node)
            self.in_async -= 1

        def visit_FunctionDef(self, node):
            prev = self.in_async
            self.in_async = 0
            self.generic_visit(node)
            self.in_async = prev

        def visit_ExceptHandler(self, node):
            # Detect bare except or `except Exception: pass` without logging/raising
            if len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
                warnings.append(f"  [HIGH-CANDIDATE] {rel}:{node.lineno}: Silent exception swallowing (`except ...: pass`)")
            self.generic_visit(node)

        def visit_Call(self, node):
            name = dotted_name(node.func)
            if self.in_async > 0 and name in BLOCKING_CALLS:
                warnings.append(f"  [HIGH-CANDIDATE] {rel}:{node.lineno}: Synchronous blocking call `{name}()` inside `async def` (AUDIT-0040)")
            if name.startswith(("logger.", "logging.", "print")):
                for arg in node.args:
                    for sub in ast.walk(arg):
                        if isinstance(sub, ast.Name) and sub.id.lower() in SENSITIVE_NAMES:
                            warnings.append(f"  [HIGH-CANDIDATE] {rel}:{node.lineno}: Potential sensitive variable `{sub.id}` in log/print output (AUDIT-0024)")
            self.generic_visit(node)

    Visitor().visit(tree)

for c in criticals:
    print(c, file=sys.stderr)
for w in warnings:
    print(w, file=sys.stderr)

if criticals or (strict and warnings):
    sys.exit(1)
if warnings:
    print(f"  -> Notice: {len(warnings)} static precision warning(s) flagged for Sub-Orchestrator (Neon) review. (Set STRICT_AST_AUDIT=1 to fail hard.)")
PY

# ------------------------------------------------------------
# [4/6] Phase 4, 9, 10: Stack Auto-Detection (Root + Monorepo Subdirs up to depth 2)
# ------------------------------------------------------------
RAN_CHECKS=()

run_rust_dir() {
  local dir="$1"
  echo "[4/6] Rust crate detected ($dir/Cargo.toml)..."
  (
    cd "$dir"
    if [[ -f "Cargo.lock" ]]; then
      echo "  -> cargo check --all-targets --locked"
      cargo check --all-targets --locked
    else
      echo "  -> cargo check --all-targets"
      cargo check --all-targets
    fi
    if cargo fmt --version >/dev/null 2>&1; then
      echo "  -> cargo fmt --all -- --check"
      cargo fmt --all -- --check
    fi
    if cargo clippy --version >/dev/null 2>&1; then
      echo "  -> cargo clippy --all-targets -- -D warnings"
      cargo clippy --all-targets -- -D warnings
    fi
    echo "  -> cargo test"
    cargo test
  )
  RAN_CHECKS+=("rust($dir)")
}

run_python_dir() {
  local dir="$1"
  echo "[4/6] Python project detected ($dir/pyproject.toml)..."
  (
    cd "$dir"
    local py_run=()
    if command -v uv >/dev/null 2>&1 && [[ -f "uv.lock" ]]; then
      echo "  -> uv lock --check"
      uv lock --check
      py_run=(uv run)
    elif [[ -x ".venv/bin/python" ]]; then
      export PATH="$PWD/.venv/bin:$PATH"
    fi

    run_py_tool_if_present() {
      local tool="$1"; shift
      if [[ ${#py_run[@]} -gt 0 ]]; then
        if "${py_run[@]}" "$tool" --version >/dev/null 2>&1; then
          echo "  -> ${py_run[*]} $tool $*"
          "${py_run[@]}" "$tool" "$@"
          return $?
        fi
      elif command -v "$tool" >/dev/null 2>&1; then
        echo "  -> $tool $*"
        "$tool" "$@"
        return $?
      fi
      return 0
    }

    run_py_tool_if_present ruff check .
    run_py_tool_if_present ruff format --check .
    if grep -q '\[tool\.mypy\]' pyproject.toml 2>/dev/null; then
      run_py_tool_if_present mypy .
    fi

    if [[ ${#py_run[@]} -gt 0 ]] && "${py_run[@]}" pytest --version >/dev/null 2>&1; then
      echo "  -> ${py_run[*]} pytest -q"
      set +e
      "${py_run[@]}" pytest -q
      local pt_code=$?
      set -e
      [[ "$pt_code" -ne 0 && "$pt_code" -ne 5 ]] && exit "$pt_code"
    elif command -v pytest >/dev/null 2>&1; then
      echo "  -> pytest -q"
      set +e
      pytest -q
      local pt_code=$?
      set -e
      [[ "$pt_code" -ne 0 && "$pt_code" -ne 5 ]] && exit "$pt_code"
    fi
  )
  RAN_CHECKS+=("python($dir)")
}

run_node_dir() {
  local dir="$1"
  echo "[4/6] Node.js project detected ($dir/package.json)..."
  (
    cd "$dir"
    # AUDIT-0050 check: warn if node_modules exists without lockfile
    if [[ -d "node_modules" && ! -f "package-lock.json" && ! -f "pnpm-lock.yaml" && ! -f "yarn.lock" && ! -f "bun.lockb" && ! -f "bun.lock" ]]; then
      echo "  [HIGH] node_modules exists in $dir without any lockfile (AUDIT-0050 reproducibility violation)!" >&2
      exit 1
    fi

    local pkg_mgr="npm"
    if [[ -f "pnpm-lock.yaml" ]] && command -v pnpm >/dev/null 2>&1; then
      pkg_mgr="pnpm"
    elif { [[ -f "bun.lockb" ]] || [[ -f "bun.lock" ]]; } && command -v bun >/dev/null 2>&1; then
      pkg_mgr="bun"
    elif [[ -f "yarn.lock" ]] && command -v yarn >/dev/null 2>&1; then
      pkg_mgr="yarn"
    fi

    has_npm_script() {
      python3 - "$1" <<'PY'
import json, sys
with open("package.json", "r", encoding="utf-8") as f:
    scripts = json.load(f).get("scripts") or {}
sys.exit(0 if sys.argv[1] in scripts else 1)
PY
    }

    for s in lint typecheck check test; do
      if has_npm_script "$s"; then
        echo "  -> $pkg_mgr run $s"
        "$pkg_mgr" run "$s"
      fi
    done
  )
  RAN_CHECKS+=("node($dir)")
}

# Discover root or monorepo subdirectories (depth <= 2)
if [[ -f "Cargo.toml" ]]; then
  run_rust_dir "."
else
  while IFS= read -r mf; do
    [[ -n "$mf" ]] && run_rust_dir "$(dirname "$mf")"
  done < <(find . -maxdepth 3 -mindepth 2 -not -path '*/.*' -not -path './target/*' -not -path './node_modules/*' -name "Cargo.toml" | sort)
fi

if [[ -f "pyproject.toml" ]]; then
  run_python_dir "."
else
  while IFS= read -r mf; do
    [[ -n "$mf" ]] && run_python_dir "$(dirname "$mf")"
  done < <(find . -maxdepth 3 -mindepth 2 -not -path '*/.*' -not -path './.venv/*' -not -path './node_modules/*' -name "pyproject.toml" | sort)
fi

if [[ -f "package.json" ]]; then
  run_node_dir "."
else
  while IFS= read -r mf; do
    [[ -n "$mf" ]] && run_node_dir "$(dirname "$mf")"
  done < <(find . -maxdepth 3 -mindepth 2 -not -path '*/.*' -not -path '*/node_modules/*' -name "package.json" | sort)
fi

# --- Custom Project Hook (scripts/ci-local.custom.sh) ---
if [[ -f "scripts/ci-local.custom.sh" ]]; then
  echo "[4/6] Running custom project checks (scripts/ci-local.custom.sh)..."
  bash "scripts/ci-local.custom.sh"
  RAN_CHECKS+=("custom(ci-local.custom.sh)")
fi

if [[ ${#RAN_CHECKS[@]} -eq 0 ]]; then
  echo "[4/6] No language manifest or scripts/ci-local.custom.sh found; baseline static & security checks passed."
else
  echo "[4/6] Completed stack checks: ${RAN_CHECKS[*]}"
fi

# ------------------------------------------------------------
# [5/6] Validate Audit Ledger Schema if Present (Phase 16-17 Early Check)
# ------------------------------------------------------------
if [[ -f "scripts/evaluate-release-gate.py" && -f "docs/audit/findings.json" ]]; then
  echo "[5/6] Validating docs/audit/findings.json schema & open CRITICAL/HIGH findings..."
  python3 scripts/evaluate-release-gate.py --mode local-precheck
else
  echo "[5/6] No docs/audit/findings.json ledger yet (skipped ledger precheck)."
fi

# ------------------------------------------------------------
# [6/6] Write Host Pre-commit Stamp (Tamper-proof outside Sandlock)
# ------------------------------------------------------------
echo "[6/6] Computing worktree snapshot hash..."
SNAPSHOT_HASH="$(compute_worktree_snapshot_hash)"
REPO_KEY="$(printf '%s' "$REPO_ROOT" | sha256sum | cut -d' ' -f1)"
STAMP_BASE="$HOME/.local/state/paseo-hooks"
STAMP_DIR="$STAMP_BASE/stamps"

if mkdir -p "$STAMP_DIR" 2>/dev/null && [[ -w "$STAMP_DIR" ]]; then
  chmod 700 "$STAMP_BASE" "$STAMP_DIR" 2>/dev/null || true
  STAMP_FILE="$STAMP_DIR/$REPO_KEY.stamp"
  umask 077
  cat > "$STAMP_FILE" <<EOF
HASH=$SNAPSHOT_HASH
EPOCH=$(date +%s)
TIMESTAMP=$(date -Iseconds)
REPO_ROOT=$REPO_ROOT
EOF
  echo "LOCAL_CI_PASSED: $SNAPSHOT_HASH"
  echo "  Stamp recorded: $STAMP_FILE"
else
  echo "LOCAL_CI_SELF_CHECK_PASSED: $SNAPSHOT_HASH"
  echo "  (Note: Executed inside sandbox without host stamp access. Host orchestrator must re-run before commit.)"
fi
