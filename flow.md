# flow.md — airGap living project overview

> Rewrite in place as architecture/flow/stack changes. Facts only; write "unverified" if unsure. No secrets, no full-file dumps.

## 1. Overview

**airGap** is a self-hosted AI chat + agent platform for companies that cannot paste confidential data into cloud AI. Employees chat with a locally-served model and run governed tools — document search, sandboxed Python, workspace file edits — directly from the chat box via slash commands. The app has TWO pages: the **Chat page** (full-screen general conversation, the default for an empty hash) and the **Code page** (a full-window IDE: explorer + Monaco editor; reached via the "Code" sidebar link or `#code`). No Chat|Code toggle exists on the Chat page; hash routing (`""` vs `#code`) separates the pages.

**Why this exists:** personal AI tools give private chat but not the *control and proof* a company needs — who used what, who approved risky steps, and a tamper-evident record. Roles are exactly two: `admin` (everything) and `employee` (chat + granted features; can request but never approve). There is no manager role.

## 2. Tech stack, and why each piece was chosen

| Piece | Choice | Why this one |
| --- | --- | --- |
| Frontend | React 18 + Vite 5 + TypeScript, hand-written CSS | Component model fits a tabbed workbench; Vite gives instant dev reloads and a dev proxy that avoids CORS; TypeScript catches shape errors (`tsc --noEmit`) before runtime. |
| Editor | `monaco-editor` (npm only, no CDN), dynamically imported | VS Code's editor, served locally; loaded via dynamic `import()` so it ships as its own chunk that only the Code page fetches. Only tokenizer contributions are imported (no language services / IntelliSense workers). |
| Backend | Python + FastAPI, pydantic `BaseModel` schemas | FastAPI's `Depends` makes auth checks declarative on every endpoint; pydantic validates request bodies automatically. (`pydantic-ai` is in `requirements.txt` but never imported — framework integration unverified.) |
| Database | SQLite by default; PostgreSQL + pgvector image in prod compose; SQLAlchemy models for both | SQLite = zero-setup dev; Postgres = real access control (INSERT+SELECT-only audit role) + vector search in prod; one ORM serves both so code doesn't fork. |
| Model server | Ollama serving `llama3.1:8b` locally | Runs on company hardware with an OpenAI-compatible endpoint, so chat and gateway code stays standard; embeddings today are a deterministic in-code hash (real `EMBED_MODEL` swap unverified). |
| Sandbox | Docker SDK path + subprocess fallback | Docker gives kernel-level isolation (no-net, capped mem/CPU, discarded after run); the fallback keeps Docker-less dev machines working. Note: the fallback runs on the HOST — see sandbox sharp edges in docs/DECISIONS.md. |
| Packaging | Docker Compose + Caddy reverse proxy | One command starts proxy/backend/db/model on an `internal: true` network with only the proxy exposed; Caddy terminates TLS internally; WORKSPACES_ROOT lives on a named volume. |
| Tests | pytest (backend, tests-first for security rules), `tsc` + `vite build` (frontend), `scripts/check_no_external_urls.sh` (offline gate) | Security rules are proven before implementation (e.g. "employee gets 403"); the URL gate fails the build on any CDN/font host reference in src or dist. |
| E2E | Playwright (devDependency ONLY, never shipped) | Automates the navigation/editor click-through and screenshots; asserts zero non-app-origin requests. |

## 3. Folder structure and each part's responsibility

```
airgap/
  Work.md  flow.md            # learning log (append) + this overview (rewrite)
  AGENTS.md  docs/WORKFLOW.md docs/DECISIONS.md docs/PRD-as-built.md
  backend/
    app/
      main.py                # FastAPI app, router wiring, GET /health
      config.py              # Settings + startup guard (WORKSPACES_ROOT placement)
      db/models.py           # engine/session, Chat(+kind,+workspace_id — unused legacy), Message
      auth/                  # User/Role models, bcrypt + JWT, /auth/login, /auth/users CRUD
      chat/                  # POST /chat (SSE + slash commands), /chat/models, /chats/{id}, /chats?kind=
      agents/                # Run/ToolCall/AgentGrant models, grants.py, executor.py (shared run path), /agents/* API
      tools/registry.py      # TOOLS (risk levels) + AGENTS (default roles) + workspace-bounded file tools
      approvals/             # Approval model, pending queue, approve/reject, history delete
      documents/             # Document/Chunk models, hash embed, upload + role-filtered search
      sandbox/               # run_code() docker/fallback, POST /sandbox/run
      gateway/               # ApiToken model, /v1/* OpenAI-compat endpoints, token mint/revoke
      workspaces/            # Workspace + FeatureGrant models, paths.py (ONE shared path-safety helper), /workspaces/* API
      features/              # /features/me + admin feature-grant toggle (code_workspace)
      audit/                 # AuditLog + record() hash chain, /audit viewer + CSV export
    tests/                   # test_phase1-9, test_spike, test_agent_grants, test_approvals_history, test_chat_commands, test_workspaces
    Dockerfile  requirements.txt
  frontend/src/
    api.ts                   # session storage, JWT attach, 401 auto-logout, SSE parser
    App.tsx                  # hash routing ("" = shell, #code = IdeView), sidebar + per-tab view switch, /features/me gate
    Login.tsx                # login form
    views/ChatView.tsx       # thread UI + composer (agent/model pickers, attach, stop/interrupt, edit/rewrite) — PROTECTED
    views/{ApprovalsView,DocsView,SandboxView,AuditView,UsersView}.tsx
    ide/                     # IDE page ONLY: IdeView.tsx (shell/tabs/save), Explorer.tsx (lazy tree),
                             #   CodeEditor.tsx (Monaco), monacoSetup.ts (local worker + tokenizers), languages.ts, ide.css (ide- prefix)
  frontend/e2e-shots/        # Playwright screenshots (generated)
  deploy/docker-compose.yml + Caddyfile + init_db.sql
  scripts/seed.py, offline_test.sh, check_no_external_urls.sh, ide_smoke.mjs (Playwright)
  workspace/                 # agent file-tool root (git-ignored)
  workspaces_data/           # user code workspaces (git-ignored, DIFFERENT from AGENT_WORKSPACE)
```

## 4. End-to-end flow

1. **Login:** credentials → `POST /auth/login` (bcrypt check) → 30-min JWT → frontend stores session, attaches `Bearer`; 401 auto-logs-out.
2. **Chat page (`""`):** full-screen chat — hero + suggestion chips, bubbles, streaming replies, composer (+ new chat via menu, attach file, Agent/Model pickers). Sidebar tabs switch real views (Documents, Sandbox; Approvals/Audit/Users for admins).
3. **Code page (`#code`, admins always; employees only with the `code_workspace` feature grant):** full-window IDE — top bar (back to chat, workspace picker, new/delete workspace), lazy file explorer (one level per expand, create/rename/delete with confirmations), Monaco tabs (one model per file, dirty dot via version ids, Cmd/Ctrl+S → `PUT` with `base_hash`), 409 conflict banner (Reload/Overwrite/Cancel), 413/415 read-only message panes, status bar (language, Ln/Col, selection, saved/unsaved). Splitters persist widths as `ide.*` localStorage prefs (UI prefs only — never file contents).
4. **Agent/tool run (one shared path):** `executor.check_grant` (explicit `agent_grants` rows replace role defaults; denial fails closed + audited) → `executor.resolve` (tool must belong to agent) → `start_run` (persist `Run`, audit).
5. **Risk gate:** low/medium (`docs_search`, `run_python`) run now; high-risk (`write_file`, `delete_file`) create an `Approval(pending)` — nothing executes inline.
6. **Approval:** admin (never the requester) approves/rejects; both audited. Decided rows are deletable history; pending rows are protected.
7. **Documents/RAG:** upload with `allowed_roles` → chunked + embedded; search filters by caller roles **before** the model sees text; doc text is untrusted.
8. **Sandbox:** `POST /sandbox/run` → `run_code()` (Docker: no network, capped resources; else restricted host subprocess); every run audited.
9. **Audit:** every login, chat, tool call, approval, user/grant/token change, and every workspace write/rename/delete/denial calls `record()` → SHA256-chained from `GENESIS`; admin-only viewer + CSV.
10. **Developer gateway:** shown-once `ag-` token → `POST /v1/chat/completions` (streaming, 20/min/token) + `GET /v1/models`.

```mermaid
flowchart LR
  UI[React workbench] -->|JWT + SSE| API[FastAPI]
  UI -->|workspaces: atomic PUT, base_hash| WS[(workspaces_data / uuid folders)]
  API -->|low/med risk| Tool[Tool: search/run_python]
  API -->|high risk| Appr[(approvals: pending)] -->|admin decides| Tool2[Tool: write/delete]
  Tool & Tool2 --> Sandbox[(Docker sandbox / fallback)]
  API -->|RAG| Docs[(documents: role-filtered SQL)]
  API --> LLM[(Ollama via LLM_BASE_URL)]
  API --> Audit[(audit_logs: hash-chained)]
  Dev[External dev tool] -->|API token| API
```

## 5. Data models and relationships

- `users` (username, password_hash) ↔ `user_roles` join ↔ `roles` (`admin`, `employee` only).
- `agent_grants(username, agent_id)`: explicit per-user agent allow list; rows present *replace* role defaults.
- `feature_grants(username, feature)` PK: row present = feature enabled (admins bypass). Feature: `code_workspace`.
- `workspaces(id uuid4-hex PK, owner, name display-only, created_at)` — on-disk folder `WORKSPACES_ROOT/<id>/`; the name NEVER appears in a path.
- `chats` → `messages`: general chat history. Legacy `kind`/`workspace_id` columns exist but are unused (code chat gets NEW tables in Stage 4).
- `runs` → `tool_calls`; `approvals`; `documents` → `document_chunks`; `api_tokens`; `audit_logs` (hash-chained).

## 6. Env vars (names only) and run commands

Offline policy is ENFORCED by `scripts/check_no_external_urls.sh` over `frontend/src` and `frontend/dist` (fails on cdn.jsdelivr.net, unpkg.com, cdnjs.cloudflare.com, fonts.googleapis.com, fonts.gstatic.com). Only the proxy is exposed; `db`/`model` sit on an `internal: true` network.

| Var | Meaning |
| --- | --- |
| `DATABASE_URL` | SQLAlchemy URL (SQLite default; Postgres in compose) |
| `LLM_BASE_URL` | OpenAI-compatible model endpoint |
| `LLM_MODEL` | Default chat model (`llama3.1:8b`) |
| `EMBED_MODEL` | Reserved for a real embed model (code uses hash embed today; unverified) |
| `JWT_SECRET` | Token signing secret (value stays in `.env`, never committed) |
| `AIRGAP_MODE` | `local_only` (default) / `cloud_allowed` (URL-refusal enforcement unverified in code) |
| `SANDBOX_TIMEOUT_S` | Default sandbox timeout (10) |
| `AGENT_WORKSPACE` | File-tool root (`./workspace`) — referenced by the startup guard |
| `WORKSPACES_ROOT` | Code workspaces root (`./workspaces_data`; must be outside `backend/`/`frontend/` and ≠ `AGENT_WORKSPACE` — guarded at startup) |
| `WORKSPACE_MAX_FILE_KB` | Max file size (1024) |
| `WORKSPACE_MAX_FILES` | Max files per workspace (2000) |
| `WORKSPACE_MAX_PER_USER` | Max workspaces per user (10) |
| `WORKSPACE_MAX_PATH_LEN` | Max relative path length (512) |
| `WORKSPACE_MAX_DEPTH` | Max path depth (20) |
| `CODE_CONTEXT_MAX_CHARS` | Code-chat prompt context budget (Stage 4) |
| `CODE_HISTORY_MAX_MESSAGES` | Code-chat history window (Stage 4) |

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=. .venv/bin/python scripts/seed.py   # admin/admin123, employee/employee123
PYTHONPATH=. .venv/bin/python -m pytest backend/tests/ -q
.venv/bin/uvicorn backend.app.main:app --port 8000
npm --prefix frontend install && npm --prefix frontend run dev   # http://localhost:5173
scripts/check_no_external_urls.sh                                 # offline gate (src + dist)
node scripts/ide_smoke.mjs                                        # Playwright click-through + screenshots
```

Production: `docker compose -f deploy/docker-compose.yml up -d --build`, import the model in the `model` service, then Wi-Fi-off `scripts/offline_test.sh`.

## 7. Glossary

- **Agent** — a named bundle of tools plus who may use it (docs/code/files); like a job title that comes with specific keys.
- **Air-gap** — the system runs with no route to the outside internet; like a vault with one guarded door.
- **Allowlist** — an explicit list of what's permitted; everything else is denied. Opposite of blocklist.
- **Approval (human-in-the-loop)** — risky work pauses as `pending` until a different person (admin, never the requester) decides; like a second signature on a large bank transfer.
- **Audit log** — append-only record of who did what and when; proof after the fact.
- **base_hash** — sha256 of the file version the client edited; mismatch = someone else wrote first → 409 with the current hash.
- **bcrypt** — a slow, salted one-way password scramble; stolen hashes don't reveal passwords.
- **Code splitting / dynamic import** — `import()` makes Vite emit a separate chunk fetched only when first needed (Monaco, IdeView); the Chat page never downloads editor code.
- **Container (Docker)** — a walled-off mini-environment the OS runs code in, with its own limits; like a zoo enclosure.
- **CORS** — browser rules blocking a page from calling other origins; the Vite dev proxy makes everything look same-origin.
- **Dirty (tab)** — editor content differs from the last saved version, tracked with Monaco's alternative version id so UNDOING back to the saved state clears the dot.
- **Feature grant** — per-user feature toggle row (`feature_grants`); admins bypass.
- **Hash chain** — each audit row embeds the previous row's fingerprint, so editing history breaks every later link; like nested wax seals.
- **JWT** — a signed, expiring identity card; the server verifies the signature instead of remembering sessions.
- **Lazy tree** — the explorer fetches ONE directory level per expand, matching the backend's cheap `tree?path=` endpoint.
- **Least privilege** — nobody (and no DB role) gets more power than the job needs.
- **Monaco model** — the in-memory text buffer behind one editor view; one model per open tab keeps per-file undo history; models are disposed when tabs close (no leaks).
- **Optimistic concurrency** — send what you *thought* was current (`base_hash`); the server rejects with the real state if it moved, instead of locking files.
- **Path traversal** — escaping a directory via `../` or encoded variants; blocked server-side by ONE shared helper (`workspaces/paths.py::safe_resolve`).
- **preventDefault (Cmd/Ctrl+S)** — stops the browser's own Save dialog so the keystroke can mean "save to the server".
- **RAG** — retrieval-augmented generation: search your documents first, then answer from the hits.
- **RBAC** — permissions come from your role (`admin`/`employee`), not your name.
- **Sandbox** — the locked-down code runner (no network, capped resources, discarded after each run); like a fume hood for untrusted chemistry.
- **SSE** — Server-Sent Events: the server pushes reply chunks over one long response for token-by-token UI.
- **Symlink escape** — a link inside the workspace pointing outside; caught by resolving REAL paths and refusing to create links.
- **Tokenizer vs language service** — a tokenizer colors text (cheap, one per language, safe to bundle); a language service understands code (IntelliSense) and needs its own workers — out of scope.
- **Token (API)** — a shown-once `ag-` credential for the gateway; only its SHA256 is stored.
- **Tool calling** — the model outputs structured "call function X with args Y" JSON instead of plain text.
- **Web worker** — a background thread; Monaco runs tokenization/offscreen rendering in one, configured locally via Vite's `?worker` import (never a CDN URL).
- **Workspace** — a user-owned folder of code files under `WORKSPACES_ROOT/<uuid>/`; the user-supplied name is display-only and never part of a path.
- **YAGNI** — "you aren't gonna need it": don't build speculative generality.
- **NAME_MAX** — POSIX per-filename-component limit (255 bytes); `safe_resolve` rejects longer components with 400 before the OS can fail with a 500.
- **Hash chain (audit)** — each `audit_logs` row stores `sha256(prev_row_hash | user | action | details)`; the first row chains from the literal `GENESIS`, so tampering with any row breaks every later hash.
- **SMOKE_OFFLINE** — env flag for `scripts/ide_smoke.mjs`: with the backend pointed at an unreachable `LLM_BASE_URL`, replies are deterministic `[offline echo]`, enabling the echo-label, Insert-into-editor and replay assertions.
- **airgap.chatId** — browser `localStorage` key holding `{id, user}` of the last general-chat thread, used to restore the thread after a page reload. Cleared on `newChat()` and `logout()` so a fresh chat never stale-restores. Only restored when `user` matches the current logged-in user.
- **Proposal card** — an in-app card under a code-chat assistant reply that offers to create a referenced file: editable path, line count, preview, [Create file] and [Reject]. Nothing is written until the user clicks Create.
- **Save as file** — every fenced code block gets a Create file button (in-app path input prefilled from the `// path:` comment, else `untitled.<ext>` guessed from the fence language). Calls `PUT /workspaces/{ws_id}/file`; rejected paths (400), oversize (413), non-UTF-8 (415) and existing files (409) show inline errors, never `alert()`.
- **treeKey** — IdeView counter incremented after a code-chat file is created; passed to `Explorer` which re-fetches its tree so newly created files appear without reloading.
- **In-app dialog** — a modal rendered inside the app (`.ide-modal` / `.ide-modal-backdrop`) instead of `window.alert`/`confirm`/`prompt`.
- **SSE buffer** — accumulating Server-Sent Events across network chunks and splitting on `\n\n` boundaries; prevents truncation when a single network chunk cuts a JSON event mid-stream.
- **Owner check (chats, proposed)** — `GET /chats/{id}` currently has no ownership check (returns 200 for any existing chat regardless of who asks). A proposed separate stage would add an `owner` column to `chats` (+ SQLite and Postgres migration), backfill/decide on existing `NULL` rows, and filter `GET /chats` by the current user.
- **Probe** — a throwaway Playwright script (`scripts/chat_history_probe.mjs`) written RED first to prove a gap (general chat reload loses the thread; stopped reply not persisted) before any protected-file fix is proposed.
