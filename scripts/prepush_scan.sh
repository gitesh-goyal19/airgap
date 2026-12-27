#!/usr/bin/env bash
# scripts/prepush_scan.sh — scan working tree AND full git history for secrets.
# Usage: ./scripts/prepush_scan.sh
# Exits non-zero if any finding is present. If history contains a secret,
# STOP and propose a history rewrite — do not push without approval.

set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FOUND=0

echo "=== Pre-push secret scan ==="
echo ""

# Patterns to hunt for
PATTERNS=(
  'password='
  'ag-[A-Za-z0-9]{20,}'           # ag- tokens
  'BEGIN PRIVATE KEY'
  'BEGIN RSA PRIVATE KEY'
  'BEGIN EC PRIVATE KEY'
  'sk-[A-Za-z0-9]{20,}'            # API-key style
  'AKIA[A-Z0-9]{16}'               # AWS key id
  'ghp_[A-Za-z0-9]{36}'            # GitHub PAT
  'eyJ[A-Za-z0-9_-]{10,}\.eyJ'     # JWT-like
  '[0-9a-f]{64}'                   # raw hex secret (32 bytes)
)

# 1) Working tree scan (ignored files still scanned via git ls-files --others)
echo "--- Working tree ---"
for pat in "${PATTERNS[@]}"; do
  # Search tracked + untracked files, exclude .git and node_modules/.venv dist
  grep -rIn --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.venv \
       --exclude='dist' --exclude='*.pyc' -E "$pat" . 2>/dev/null | grep -v '^/dev/null' && FOUND=1
done

# Personal paths and emails in tree
grep -rIn --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.venv \
     --exclude='dist' -E '/Users/[^/]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' . 2>/dev/null && FOUND=1

# .env / *.db files tracked
echo "--- Sensitive files tracked ---"
git ls-files | grep -E '(\.env$|\.db$|\.sqlite|credentials|secrets|private_key)' && FOUND=1

echo ""
echo "--- Git history (all branches) ---"
# 2) History scan: every commit's full diff
git log --all -p 2>/dev/null | grep -In -E \
  'password=|ag-[A-Za-z0-9]{20,}|BEGIN (PRIVATE|RSA|EC) PRIVATE KEY|sk-[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16}|ghp_[A-Za-z0-9]{36}|eyJ[A-Za-z0-9_-]{10,}\.eyJ|[0-9a-f]{64}|/Users/[^/]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' && FOUND=1

echo ""
if [ "$FOUND" -eq 0 ]; then
  echo "prepush_scan.sh: CLEAN — no secrets found in tree or history"
  exit 0
else
  echo "prepush_scan.sh: FINDINGS DETECTED — review above before pushing"
  echo "If any finding is a real secret in history: STOP, propose a history rewrite,"
  echo "do not push without approval."
  exit 1
fi
