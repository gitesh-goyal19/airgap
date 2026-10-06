#!/bin/bash
# Phase 8 offline proof. Run with Wi-Fi off after `docker compose up`.
set -e
cd "$(dirname "$0")/.."
echo "== backend health (via internal network) =="
docker compose -f deploy/docker-compose.yml exec -T backend python -c "import urllib.request; print(urllib.request.urlopen('http://localhost:8000/health').read().decode())"
echo; echo "== model present =="
docker compose -f deploy/docker-compose.yml exec -T model ollama list
echo; echo "== outside egress from backend must FAIL =="
if docker compose -f deploy/docker-compose.yml exec -T backend python -c "import urllib.request; urllib.request.urlopen('https://example.com', timeout=8)" >/dev/null 2>&1; then
  echo "FAIL: backend reached the internet"; exit 1
else
  echo "PASS: no outside egress from backend"
fi
echo "== backend test suite =="
PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q 2>&1 | tail -n 3
