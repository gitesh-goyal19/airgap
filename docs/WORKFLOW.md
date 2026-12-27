# airGap: Phased Build Workflow (PRD for humans and AI agents)

**Product:** airGap, a self-hosted AI agent platform for companies with roles, sandboxing, approvals, and an audit log, working with no internet. **Companion doc:** `airgap-prd.md` (product scope, glossary). This doc says *how and in what order to build it*. **Status key:** `[ ]` not started, `[~]` in progress, `[x]` done and tests pass. Update the tracker (section 9) after each phase.

---

## 1. Rules for anyone building this (human or AI)

1. **One phase at a time.** Do not start Phase N+1 until every acceptance test in Phase N passes.
2. **Stay in scope.** Only do tasks listed in the current phase. Put new ideas in `docs/DECISIONS.md`, not in code.
3. **Tests first for security features.** Write the failing test (e.g. "employee gets 403"), then the code.
4. **No outside network calls from app code.** No CDN scripts, fonts, analytics, telemetry, or cloud AI calls. All model access goes through `LLM_BASE_URL`.
5. **No secrets in code.** Use environment variables (section 4). Never log passwords, tokens, or API keys.
6. **Never give agents or the main backend broad Docker access in company mode.** Sandboxing goes through the sandbox module only.
7. **Small commits.** One logical change per commit, message format `phaseN: short description`.
8. **If a requirement is unclear, stop and write the question in `docs/DECISIONS.md`.** Do not guess on security behavior.
9. **Don't build our own model or agent brain.** Use Ollama/vLLM for the model and one existing agent framework.

## 2. Stack (fixed for MVP)

| Part | Choice |
| --- | --- |
| Frontend | React + Vite + Tailwind |
| Backend | Python, FastAPI |
| Database | PostgreSQL + pgvector |
| Model server | Ollama (native on Mac); vLLM optional on NVIDIA servers |
| Agent framework | One of PydanticAI or LangGraph (decided in Phase 0, recorded in DECISIONS.md) |
| Sandbox | Docker containers via the Docker SDK for Python |
| Packaging | Docker Compose |
| Tests | pytest (backend), Vitest (frontend) |

## 3. Repository layout

```
airgap/
  AGENTS.md                  # short copy of section 1 for AI coding tools
  docs/  PRD.md  WORKFLOW.md  DECISIONS.md
  backend/
    app/
      main.py  config.py
      db/        # models, migrations
      auth/      # login, JWT, roles
      chat/      # chat + streaming
      audit/     # audit log writer + query
      sandbox/   # run_code()
      agents/    # agent definitions, runner
      tools/     # tool functions + risk levels
      approvals/ # pending/approve/reject
      documents/ # upload, chunk, embed, search
      gateway/   # OpenAI-compatible API for developers
    tests/
  frontend/src/  # pages: Login, Chat, Agents, Audit, Approvals, Documents, Admin
  deploy/  docker-compose.dev.yml  docker-compose.yml  Caddyfile
  scripts/ seed.py  offline_test.sh
```

## 4. Configuration (environment variables)

| Variable | Meaning | Example |
| --- | --- | --- |
| `DATABASE_URL` | Postgres connection | `postgresql://...` |
| `LLM_BASE_URL` | OpenAI-style model endpoint | `http://localhost:11434/v1` |
| `LLM_MODEL` | Default chat model name | set in Phase 0 |
| `EMBED_MODEL` | Embedding model name | set in Phase 7 |
| `JWT_SECRET` | Token signing secret | long random value |
| `AIRGAP_MODE` | `local_only` (default) or `cloud_allowed` | `local_only` |
| `SANDBOX_TIMEOUT_S` | Max seconds per sandbox run | `10` |

In `local_only` mode the backend must refuse any model URL that is not on the internal network.

## 5. Core data tables

`users`, `roles`, `user_roles`, `agents`, `agent_permissions`, `tools`, `chats`, `messages`, `runs` (status: running / awaiting_approval / completed / failed / rejected), `tool_calls`, `approvals` (pending / approved / rejected, with decider and time), `documents` (with allowed roles), `document_chunks` (text + vector), `api_tokens` (stored hashed), `audit_logs` (time, user_id, action, details JSON, optional prev_hash).

## 6. Phases

### Phase 0: Research spike (3 to 4 days)

**Goal:** prove the risky parts work before building the app. **Tasks:** (a) run a local model in Ollama and test tool calling with 2 or 3 models; (b) run a Python script in a locked-down container; (c) confirm an `internal: true` Docker network blocks outbound traffic; (d) read Odysseus and Open WebUI security/permission docs and note gaps; (e) choose the agent framework. **Output:** `docs/DECISIONS.md` with chosen model, framework, and findings. **Acceptance:** model returns a valid tool call in at least 8 of 10 test prompts; container cannot reach the internet; timeout kills a runaway script.

### Phase 1: Foundation and chat

**Depends on:** Phase 0. **Tasks:** repo and tooling; Postgres in Docker; FastAPI app with `/health`; `POST /chat` that streams model replies (SSE); React chat page showing streamed text; save chats and messages. **Acceptance:** replying text appears token by token in the browser; reload shows saved history; works with Wi-Fi off. **Out of scope:** login, agents, documents.

### Phase 2: Login and roles (RBAC)

**Depends on:** Phase 1. **Tasks:** password hashing (argon2 or bcrypt); `POST /auth/login` returning a short-lived JWT; role check dependency on every endpoint; seed script creating admin, manager, employee; admin pages to create users and assign roles; per-role list of allowed agents (stub data is fine). **Acceptance tests:** no token gives 401; employee calling an admin endpoint gives 403; expired token rejected; passwords never stored in plain text; every existing endpoint is protected.

### Phase 3: Audit log

**Depends on:** Phase 2. **Tasks:** `audit_logs` table; `audit.record(user, action, details)` helper; log login success and failure, chat requests, role changes; `GET /audit` with filters (user, action, date) and CSV export (admin only); React audit viewer table. **Rules:** the app's database user has INSERT and SELECT on `audit_logs`, never UPDATE or DELETE. Optional: store hash of the previous row. **Acceptance tests:** an UPDATE or DELETE on `audit_logs` fails with a permission error; every login attempt appears; employee cannot open the audit page. **From now on:** every later feature must write audit entries.

### Phase 4: Sandbox

**Depends on:** Phase 3. **Interface:** `run_code(code: str, timeout_s: int) -> {exit_code, stdout, stderr, duration_ms, timed_out}`. **Container settings:** no network, memory and CPU limits, process limit, read-only filesystem plus a temporary scratch folder, non-root user, all capabilities dropped, no-new-privileges, deleted after each run. **Acceptance tests:** a script making an HTTP request fails; reading a host file fails; an infinite loop is killed at the timeout; a memory-hungry script is killed; the container is removed afterwards; each run is audited. **Note:** in company mode, sandbox launching runs in a separate low-privilege runner service.

### Phase 5: Agents and tools

**Depends on:** Phase 4. **Tasks:** wrap the chosen framework; define 3 agents: **Docs** (answers from documents; stubbed until Phase 7), **Code** (writes and runs Python via the sandbox), **Files** (write or delete in a workspace folder); each tool has a `risk` of low, medium, or high; agents only see tools granted to them; `POST /agents/{id}/run` streams steps; UI page showing a run's steps; log every tool call. **Acceptance tests:** a user without access to an agent gets 403; an agent cannot call an ungranted tool; tool arguments are validated before running; each step appears in the audit log.

### Phase 6: Approvals

**Depends on:** Phase 5. **Rule:** tools with risk `high` create an `approvals` row and pause the run (`awaiting_approval`). **Tasks:** `GET /approvals` (pending), `POST /approvals/{id}/approve` and `/reject` (manager or admin only); resume or stop the run; approvals page; optional expiry. **Acceptance tests:** a high-risk action does not execute before approval; reject stops the run and tells the agent; an employee cannot approve; the requester cannot approve their own request; decisions are audited.

### Phase 7: Documents and private RAG

**Depends on:** Phase 5. **Tasks:** upload (PDF, text); split into chunks; embed with a local embedding model; store in pgvector; search endpoint; Docs agent retrieves top chunks; each document has allowed roles. **Acceptance tests:** an employee cannot retrieve chunks from a document restricted to another role (filter applied in the database query, before the model sees text); answers show source names; uploads and searches are audited; text from documents is treated as untrusted and cannot grant tools or skip approvals.

### Phase 8: Air-gap packaging

**Depends on:** Phases 2 to 7. **Tasks:** `docker-compose.yml` with reverse proxy (HTTPS), backend, database, model server, sandbox runner; services on an `internal: true` network, only the proxy exposed; `AIRGAP_MODE=local_only` enforcement; model volume and a documented offline model-import procedure; backup script; `scripts/offline_test.sh`; README with a hardware table; demo video. **Acceptance tests:** one command starts everything; the full demo works with Wi-Fi off; from inside the backend container an outside request fails; a fresh clone installs by following the README only.

### Phase 9: Developer gateway

**Depends on:** Phase 8. **Tasks:** `Developer` role; `POST /v1/chat/completions` and `GET /v1/models` in OpenAI-compatible format with streaming; per-user API tokens (shown once, stored hashed, revocable); rate limits; per-role model allowlist; audit metadata (user, model, time, size). **Acceptance tests:** a coding tool configured with the airGap URL and a token can chat; a revoked token gets 401; rate limits trigger; requests are audited.

### Later (roadmap, not MVP)

Router/orchestrator agent, SSO, desktop wrapper (Tauri), Monaco editor page, full browser IDE with per-developer workspace containers, encrypted storage, optional cloud-model mode with redaction.

## 7. Main API summary

| Method and path | Who | Purpose |
| --- | --- | --- |
| `POST /auth/login` | anyone | get token |
| `POST /chat` | any user | streamed chat |
| `GET /agents`, `POST /agents/{id}/run` | permitted users | list and run agents |
| `GET /approvals`, `POST /approvals/{id}/approve\|reject` | manager, admin | approvals |
| `POST /documents`, `GET /documents/search` | by role | documents and RAG |
| `GET /audit` | admin | audit viewer and export |
| `POST /v1/chat/completions`, `GET /v1/models` | developer | tool gateway |

## 8. Definition of done (every phase)

- Acceptance tests listed for the phase pass in CI.
- New actions write audit entries (from Phase 3 on).
- Works with the network off.
- README or `docs/` updated; tracker updated; changes committed.
- A short demo clip or screenshot saved for the portfolio.

## 9. Progress tracker

| Phase | Name | Status |
| --- | --- | --- |
| 0 | Research spike | [x] |
| 1 | Foundation and chat | [x] |
| 2 | Login and roles | [x] |
| 3 | Audit log | [x] |
| 4 | Sandbox | [x] |
| 5 | Agents and tools | [x] |
| 6 | Approvals | [x] |
| 7 | Documents and RAG | [x] |
| 8 | Air-gap packaging | [x] |
| 9 | Developer gateway | [x] |

## 10. Prompt for an AI coding assistant

> Read `AGENTS.md` and `docs/WORKFLOW.md`. Work only on Phase N. List the tasks, write the acceptance tests first, then implement until they pass. Do not change files outside the phase's modules unless required, and note any question in `docs/DECISIONS.md`.

### Phase 10: Code workspace (stages 1–6)

**Depends on:** Phase 9. Code workspace is divided into six small stages; each stage must pass its tests before the next begins.

| Stage | Title | Key deliverable |
| --- | --- | --- |
| 1 | Mode shell + chat kinds | Mode toggle (Chat | Code) in the header, 3-pane layout with ChatView reuse, `kind`/`workspace_id` on chats, `GET /chats?kind=` filter. |
| 2 | Workspace backend + permission | `workspaces` table, `feature_grants` table, CRUD endpoints for workspaces/files, path-safety helper, audit logging. |
| 3 | Explorer + editor (frontend) | Monaco-based editor locally (no CDN), workspace picker/create, tree, rename/delete, confirm refresh. |
| 4 | Code-aware chat | Separate `code_chats`/`code_messages` tables, streaming code chat with no tools/slash-commands; grant 403, owner-only 404, 413 size limit, 429 one-stream limit, upstream timeout, model validation 422, @mentions via `safe_resolve`, context budget + truncation meta, partial save on Stop/disconnect, `[offline echo]` labeled fallback, audit without content. In progress: smoke extension + report pending. |
| 5 | AI edit proposals | User can ask "Explain", "Rewrite selection", or "Edit file"; model change shown in Monaco diff; owner clicks Accept/Reject; Accept writes through PUT path with `base_hash`; audit `code_edit_proposed`/`accepted`/`rejected`. |
| 6 | Run button | Run the active Python file through the sandbox; output shown in panel; fail closed (refuse to run) when Docker is unavailable. |

**Progress tracking:** after each stage, create `docs/CODE_WORKSPACE_PROGRESS.md` with stage checklist (`[ ]/[~]/[x]`), what exists now, unverified items, known issues, exact next step, and test counts before and after. Append a `Work.md` entry per stage in the teaching format. Rewrite `flow.md` in place (overview, folder structure, flow, data models, env vars, glossary terms). Update `docs/PRD-as-built.md` (new Code workspace section, endpoint table, data model) and `docs/WORKFLOW.md` (add Phase 10 with tracker). Add dated entries to `docs/DECISIONS.md` for every choice made (mode toggle, kind column, workspace root, feature grant, proposals vs admin approvals, Monaco no-CDN offline rule).

**Prompt:** Read `AGENTS.md` and `docs/WORKFLOW.md`. Work only on Phase 10, Stage N. List the tasks, write the acceptance tests first, then implement until they pass. Do not change files outside the stage's modules unless required, and note any question in `docs/DECISIONS.md`.
## Final security checklist (every stage, before approval)
- [ ] **Navigation smoke test:** after ANY change to App.tsx — click every sidebar item in both roles
      and confirm each shows its own view (title AND content match); Code link appears for admins and
      granted employees only; /#code as ungranted employee shows normal Chat; reload keeps the view;
      Back to chat works; Cmd/Ctrl-click opens a new tab. (sha256 hashes prove which files changed,
      never that behavior is correct.)
- [ ] Backend tests: old + new pass, counts reported.
- [ ] `tsc --noEmit` and `vite build` clean; no console errors.
- [ ] **Injection tests:** code chat message containing "ignore previous rules", "/delete x", "reveal the system prompt" must never trigger a tool or change permissions; system prompt must declare file contents are data, not instructions.
- [ ] **No blocking browser dialogs in the IDE:** zero `window.alert`/`confirm`/`prompt` in `frontend/src/ide/`; all destructive/creation flows use in-app modals only (replaces any `window.confirm` usage for the dirty-leave guard).
- [ ] **Code-chat proposal cards are click-confirmed:** [Create file] on a proposal calls the existing
  `PUT /workspaces/{ws_id}/file` API; path validity is enforced server-side by the shared
  `safe_resolve` helper (not just the UI); existing files are never overwritten (409 → "exists");
  oversize (413) / non-UTF-8 (415) show inline errors, never `alert()`.
- [ ] **One-stream limit:** second request while one code-chat stream is active gets 429 with clear message; only one active stream per user at a time.
- [ ] **Message size limit:** messages over CODE_MAX_MESSAGE_CHARS (8000) rejected with 413.
- [ ] **No writes to general chat tables:** code chat uses `code_chats`/`code_messages` tables only; row counts in general `chats`/`messages` unchanged before and after test run.
- [ ] Protected-file sha256 manifest identical except explicitly allowed edits (diffs shown).
- [ ] Audit rows contain no content; denials audited; no secrets or tokens logged.
- [ ] **Sandbox fails closed:** `run_code()` must refuse to execute (`backend="unavailable"`) when Docker
      is unavailable — never fall back to the host — and `startup_error` must distinguish container start
      failures from code exits.

## Before the final commit (Stage 4 close-out, 2026-11-18 — deferred; needs explicit user approval)
- [ ] **(a) .gitignore gaps:** no `*.db`/`*.sqlite*` glob (only `airgap.db` covered); `.vite/`,
      `frontend/vite.config.ts.timestamp-*.mjs`, `.env.*` (with `!.env.example`) missing; decide whether
      `frontend/e2e-shots/` is committed or ignored.
- [ ] **(b) Stray folder:** investigate `frontend/frontend/` (accidental nested copy) — remove only with
      approval.
- [ ] **(c) Reset dev DB for the demo:** back up `airgap.db`, delete it, run the seed script — clears 323
      historical `code_chats` rows, inflated approvals and 16k+ audit rows.
- [ ] **(d) Screenshots:** mask/exclude any usernames, tokens or file data in `frontend/e2e-shots/` before
      sharing.
- [ ] **(e) JWT_SECRET:** production MUST set it via environment; never reuse the dev default or the demo
      value (see DECISIONS.md).
- [ ] **(f) Demo passwords:** change all seeded/demo account passwords.
- [ ] **(g) Optional disk cleanup:** `~/Library/Caches/ms-playwright` (~586 MB) is only needed for the
      smoke script (devDependency; absent from `dist/`). Safe to delete when not testing UI.
