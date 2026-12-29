# airGap

Self-hosted AI agent platform for companies that cannot send data to the building. Roles, sandboxing, approvals, audit log — all working with no internet.

[![Backend Tests](https://img.shields.io/badge/tests-185%20passed-green)](https://github.com/gitesh-goyal19/airgap)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Status: v0.9

## What is airGap?

airGap is a self-hosted AI agent platform for companies that cannot send data to the building. It lets employees chat with a local model, run agents and tools in locked-down sandboxes, manage documents/RAG, approve high-risk actions, and audit every action — all without internet access. Your data, your models, your code — nothing leaves your environment.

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

## Threat Model and Known Limitations

- **Docker Desktop required** for sandbox isolation on macOS
- **SQLite dev database** has no append-only enforcement (Postgres role-based protection available in production)
- **Audit HMAC key is optional**; plain SHA-256 is used when `AUDIT_HMAC_KEY` is not set
- **Small local model (llama3.1:8b)** limits code generation quality
- **Single-node deployment only**, not independently audited
- **No per-user owner check on chats yet** — any logged-in user can read another user's chat by ID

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

## Requirements

- Python 3.12+
- Node 20+
- Ollama with `ollama pull llama3.1:8b`
- Docker Desktop (needed only for the sandbox/Run button)

## Configuration (env var names only)

| Variable | Meaning | Example |
|----------|---------|---------|
| `DATABASE_URL` | Postgres connection | `postgresql://...` |
| `LLM_BASE_URL` | OpenAI-style model endpoint | `http://localhost:11434/v1` |
| `LLM_MODEL` | Default chat model | `llama3.1:8b` |
| `JWT_SECRET` | Token signing secret | `openssl rand -hex 32` |
| `AIRGAP_MODE` | `local_only` (default) or `cloud_allowed` | `local_only` |
| `SANDBOX_TIMEOUT_S` | Max seconds per sandbox run | `10` |
| `ACCESS_TOKEN_MINUTES` | Access token lifetime | `15` |
| `REFRESH_ABSOLUTE_HOURS` | Refresh token absolute cap | `8` |
| `COOKIE_SECURE` | Secure cookie flag (production) | `false` |
| `ADMIN_INITIAL_PASSWORD` | Admin password for production | `>=12 chars` |
| `AUDIT_HMAC_KEY` | Optional keyed audit hashes | (unset = plain SHA-256) |
| `WORKSPACES_ROOT` | Code workspace root | `./workspaces_data` |
| `WORKSPACE_MAX_PER_USER` | Max workspaces per user | `10` |
| `CODE_MAX_MESSAGE_CHARS` | Max code chat message length | `8000` |

## Testing

Run `scripts/verify_all.sh` for backend tests, TypeScript check, Vite build, URL gate, and Playwright smoke tests:

```bash
bash scripts/verify_all.sh
```

## Production (Air-Gap)

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

Only the Caddy reverse proxy is exposed. All other services live on an `internal: true` Docker network.

## Architecture

```mermaid
graph TD
    User[User Browser] -->|HTTPS| Caddy[Caddy Reverse Proxy]
    Caddy -->|HTTP| Frontend[Frontend (React + Vite)]
    Caddy -->|HTTP| Backend[Backend (FastAPI)]
    Backend -->|HTTP| Ollama[(Ollama/vLLM Model Server)]
    Backend -->|Docker API| Docker[Docker Sandbox Container]
    Backend -->|SQL| Postgres[(PostgreSQL + pgvector)]
    Frontend -->|API Calls| Backend
```

## Roadmap

- [x] Phases 0-9: Research spike through Developer Gateway
- [x] Phase 10: Code Workspace (IDE, code chat, run button, refresh tokens)
- [ ] Phase 11+: Router/orchestrator agent, SSO, desktop wrapper (Tauri), encrypted storage

## License

MIT — see [LICENSE](LICENSE).
