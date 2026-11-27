# airGap — self-hosted AI agent platform (MVP)

Roles, sandboxing, approvals, audit log. No data leaves the building.

## Quickstart (dev, SQLite)

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=. .venv/bin/python scripts/seed.py   # admin/admin123, employee/employee123
PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q
.venv/bin/uvicorn backend.app.main:app --port 8000
```

Frontend (full workbench — login, chat, agents, approvals, documents, sandbox, audit):

```bash
npm --prefix frontend install
npm --prefix frontend run dev   # http://localhost:5173, proxies API on :8000
```

Seeded logins: admin/admin123 (full access, manages users) · employee/employee123.
Role-gated tabs (Approvals, Audit, Users need admin) mirror
server-side enforcement. Or call `POST /chat` (SSE) with a `POST /auth/login` JWT.

## Production (air-gap, needs Docker Desktop)

```bash
brew install --cask docker   # macOS, requires admin password; launch the app once
docker compose -f deploy/docker-compose.yml up -d --build
# offline model import:
docker compose exec model ollama pull llama3.1:8b
scripts/offline_test.sh      # run with Wi-Fi off
```

Only `proxy` is exposed. `backend/db/model` live on `internal: true`.
`AIRGAP_MODE=local_only` refuses non-internal model URLs.

## Hardware (verify on your machine)

| Setup | RAM | Model | Notes |
|---|---|---|---|
| Mac M4 16GB (dev) | 16GB unified | llama3.1:8b via Ollama | tool calls 10/10 |
| Server w/ NVIDIA | 32GB+ | vLLM + 8–13B | production target |

## Layout

`backend/app/{auth,chat,audit,sandbox,agents,tools,approvals,documents,gateway}`
`deploy/docker-compose.yml` + `Caddyfile` + `init_db.sql`
# airgap
