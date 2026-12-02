# Shared paths for the verify-ucla-campus-world helpers. Sourced, not run.
SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$SKILL_DIR/../../.." && pwd)"
TOOLS="$SKILL_DIR/.tools"                                   # playwright lives here (gitignored)
RUNS_ROOT="${TMPDIR:-/tmp}/ucw-verify"                       # per-run state: build, pid, port, server log (deleted by cleanup)
EVIDENCE_ROOT="$REPO/client/.shots/verify"                   # proof artifacts (gitignored, survive cleanup)
run_dir() { echo "$RUNS_ROOT/$1"; }
need_run() { [ -n "${1:-}" ] || { echo "usage: $0 <run-id>" >&2; exit 64; }; [ -d "$(run_dir "$1")" ] || { echo "no run '$1' under $RUNS_ROOT (launch it first)" >&2; exit 66; }; }
