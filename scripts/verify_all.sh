#!/usr/bin/env bash
# verify_all.sh — run all checks that need no live model.
# Usage: ./scripts/verify_all.sh
# Prints plain PASS/FAIL lines, exits non-zero on any failure.

set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FAIL=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; FAIL=1; }

echo "=== Backend test suite ==="
if PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q -p no:cacheprovider > /tmp/verify_backend.log 2>&1; then
  tail -1 /tmp/verify_backend.log | grep -qE "^[0-9]+ passed" && pass "backend suite" || fail "backend suite"
else
  fail "backend suite (exit non-zero)"
fi

echo "=== TypeScript typecheck + Vite production build ==="
if npm --prefix frontend run build > /tmp/verify_build.log 2>&1; then
  pass "tsc --noEmit + vite build"
else
  fail "tsc --noEmit + vite build"
fi

echo "=== URL gate (no external hosts in frontend) ==="
if bash scripts/check_no_external_urls.sh > /tmp/verify_urlgate.log 2>&1; then
  pass "URL gate"
else
  fail "URL gate"
fi

echo "=== Playwright: uifix_verify ==="
if node scripts/uifix_verify.mjs > /tmp/verify_uifix.log 2>&1; then
  pass "uifix_verify.mjs"
else
  fail "uifix_verify.mjs"
fi

echo "=== Playwright: chat_history_probe ==="
if node scripts/chat_history_probe.mjs > /tmp/verify_probe.log 2>&1; then
  pass "chat_history_probe.mjs"
else
  fail "chat_history_probe.mjs"
fi

echo "=== Playwright: agent_feel_smoke ==="
if node scripts/agent_feel_smoke.mjs > /tmp/verify_agent_feel.log 2>&1; then
  pass "agent_feel_smoke.mjs"
else
  fail "agent_feel_smoke.mjs"
fi

echo "=== Playwright: agent_feel_fixed_reply ==="
if node scripts/agent_feel_fixed_reply.mjs > /tmp/verify_agent_feel_fixed.log 2>&1; then
  pass "agent_feel_fixed_reply.mjs"
else
  fail "agent_feel_fixed_reply.mjs"
fi

echo ""
if [ "$FAIL" -eq 0 ]; then
  echo "verify_all.sh: ALL PASS"
  exit 0
else
  echo "verify_all.sh: FAILURES DETECTED"
  exit 1
fi
