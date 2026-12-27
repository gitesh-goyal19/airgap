#!/bin/sh
# Stage 3 gate: airGap is air-gapped — the app must never reference an external
# host. Fails if frontend/src or frontend/dist mention any of the usual CDN /
# font-host suspects. Investigate every hit; NEVER silence or broaden this list.
set -e

cd "$(dirname "$0")/.."

HOSTS="cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com"

fail=0
for target in frontend/src frontend/dist; do
  [ -d "$target" ] || continue
  hits=$(grep -rInE "$HOSTS" "$target" 2>/dev/null || true)
  if [ -n "$hits" ]; then
    echo "FAIL: external host references in $target:"
    echo "$hits"
    fail=1
  else
    echo "OK: $target has no external host references"
  fi
done

exit $fail
