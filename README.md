# airGap

Self-hosted AI agent platform for companies that cannot send data to the building. Roles, sandboxing, approvals, audit log — all working with no internet.

[![Backend Tests](https://img.shields.io/badge/tests-182%20passed-green)](https://github.com/gitesh-goyal19/airgap)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## What is airGap?

airGap is a self-hosted AI agent platform for companies with roles, sandboxing, approvals, and an audit log, working with no internet. Everything runs locally — your data, your models, your code — nothing leaves your environment.

## Features

- **Chat:** Streamed conversations with a local model (Ollama/vLLM)
- **Agents:** Docs, Code, and Files agents with per-user grants
- **Approvals:** High-risk tools pause for manager/admin approval before executing
- **Documents:** Upload PDFs/text, private RAG with role-based access
- **Sandbox:** Run Python/C++ code in locked-down Docker containers (no network, read-only FS)
- **Audit Log:** Append-only, hash-chained audit log of all actions
- **Code Workspace:** Full-window IDE with Monaco editor, file management, and code chat
- **Air-Gap Packaging:** Docker Compose with reverse proxy, all services on an internal network

## Security Model

| Claim | Test That Proves It |
|-------|---------------------|
| No data leaves the building | No CDN, no external fonts, no telemetry; all model access via `LLM_BASE_URL` (local only) |
| Sandboxed code execution | Docker containers with `network_mode=none`, read-only FS, no-new-privileges, dropped capabilities |
| Cross-user data isolation | IDOR sweep tests for all user-scoped routes (chats, workspaces, approvals, documents, gateway tokens) |
| Audit log integrity | `GET /audit/verify` recomputes every hash; tamper detection tests |
| High-risk actions require approval | High-risk tools create pending approval rows; reject stops the run |
| Fails closed when sandbox unavailable | `run_code()` returns `backend="unavailable"`, never executes on host |

## Quickstart (Dev)

```bash
# Backend
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=. .venv/bin/python scripts/seed.py   # admin/admin123, employee/employee123
PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q
PYTHONPATH=. .venv/bin/python -m uvicorn backend.app.main:app --port 8000

# Frontend
npm --prefix frontend install
npm --prefix frontend run dev   # http://localhost:5173
```

## Production (Air-Gap)

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

Only the Caddy reverse proxy is exposed. All other services live on an `internal: true` Docker network.

## Benchmarks

See [docs/BENCHMARKS.md](docs/BENCHMARKS.md) for time to first token, sandbox latency, audit writes/s, and document search latency.

## Roadmap

- [x] Phases 0-9: Research spike through Developer Gateway
- [x] Phase 10: Code Workspace (IDE, code chat, run button, refresh tokens)
- [ ] Phase 11+: Router/orchestrator agent, SSO, desktop wrapper (Tauri), encrypted storage

## License

MIT — see [LICENSE](LICENSE).

## Known Limitations

- Docker Desktop required for sandbox isolation on macOS
- SQLite dev database has no append-only enforcement (Postgres role-based protection available in production)
- Audit HMAC key is optional; plain SHA-256 is used when `AUDIT_HMAC_KEY` is not set
- Small local model (llama3.1:8b) limits code generation quality
- Single-node deployment only
- Not independently audited
