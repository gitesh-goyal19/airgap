# airGap v1.0.0 Release Notes

## What is airGap?

airGap is a self-hosted AI agent platform for companies that want AI capabilities with
zero data leaving their environment. It runs entirely offline with local models
(Ollama/vLLM), Docker sandboxing, role-based access control, an append-only audit log,
tool approvals, and an OpenAI-compatible developer gateway.

## What's in v1.0.0

**Core platform (Phases 0–9):**
- Login & RBAC (admin/employee roles, JWT access + HttpOnly refresh tokens)
- Streaming chat with local model (SSE)
- Append-only audit log with hash chain
- Docker sandbox (no network, read-only FS, resource limits, fail-closed)
- Agents and tools with risk-based approvals
- Documents + private RAG (pgvector)
- Air-gap Docker Compose packaging (internal network, reverse proxy)
- OpenAI-compatible developer gateway with rate limits and model allowlist

**Code workspace (Phase 10):**
- Full-window IDE page (`#code`) with Monaco editor (local, no CDN)
- Workspace backend with path-safety helper (`safe_resolve`)
- Feature-gated code workspace access (`code_workspace` grant)
- Separate code chat (`code_chats`/`code_messages` tables)
- AI file-proposal cards with click-to-create
- Run button for Python/C++ files via sandbox (64 KB output cap)
- Rotating refresh tokens (15 min access / 8 h absolute cap)

**Security & quality:**
- 167 backend tests pass, 0 failed
- verify_all.sh all PASS (backend suite + tsc + vite build + URL gate + 4 Playwright scripts)
- Path traversal/symlink escape protection
- IDOR sweep across user-scoped routes
- Audit chain verification (advisory lock for concurrent writes)
- CSP security headers, no external network calls at runtime

## Known limitations

- Docker Desktop required for sandbox isolation (Mac) — socket access is required
- SQLite dev DB has no append-only enforcement (Postgres role-based protection available)
- Audit HMAC key optional (plain SHA-256 default)
- Small 8B model limits code-generation quality
- Single-node deployment only

## Getting started

```bash
# Dev
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=. .venv/bin/python scripts/seed.py
PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q
.venv/bin/uvicorn backend.app.main:app --port 8000
npm --prefix frontend install && npm --prefix frontend run dev

# Production (air-gap, Docker)
docker compose -f deploy/docker-compose.yml up -d --build
```

See README.md for full quickstart and deployment docs.
