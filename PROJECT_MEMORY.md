# PROJECT_MEMORY.md: airGap

**Last updated:** 2026-11-19 (baseline created from the chat history accessible in this conversation plus the saved project memory notes; no earlier PROJECT_MEMORY.md was available).
**Reading guide:** items marked *(tool-reported)* come from reports pasted from the user's AI coding tool and were not independently verified by Claude. Items marked **UNVERIFIED** are unconfirmed.

## 1. Project name and purpose
- **Name:** airGap. A resume/portfolio project: a self-hosted, on-premises AI chat and agent platform for companies that cannot send confidential data to cloud AI.
- **Core promise:** the model runs on the company's own hardware; no app code calls the outside network; all model traffic goes through `LLM_BASE_URL`.
- **What makes it different:** control and proof for teams (roles, per-user agent grants, human approvals for risky actions, sandboxed code, append-only hash-chained audit log). It is not a personal workspace like Odysseus and not a thin wrapper around a cloud API.
- **Builder context:** built on a single Mac (Apple M4, 16 GB unified memory) with a local `llama3.1:8b` via Ollama. A company deployment is designed as one server plus many laptops using a browser.

## 2. Requirements and non-negotiable constraints
- Local-only: no CDNs, external fonts, analytics, or cloud model calls from app code or the frontend bundle.
- Exactly two roles: `admin` and `employee` (manager role removed on purpose).
- Do not build our own model or agent "brain"; use existing open-source pieces.
- The general Chat page is fully working and must not be touched or restyled. The IDE is a separate page with its own code chat stored separately.
- Security rules: one shared path-safety helper for all workspace file access; workspaces are never the airGap source folder; owner-only access to workspaces; admin may list workspace metadata and delete workspaces but may not read their files; AI file edits (when built) are owner-accepted proposals; risky agent tools need an admin approval (never self-approved).
- Never put file contents, chat text, tokens, or passwords in audit rows.
- **User's working preferences:** simple explanations that teach the technical terms; detailed, stage-gated prompts for the AI coding tool; proof (real output) over claims; git commits and git/hygiene steps are deferred to the very end of the project.
- **Rules given to the AI coding tool:** no state-changing git commands; back up before each stage; protected-file hash manifest (49 entries) must only differ in approved files; tests first; evidence only ("not run" when not run); one stage at a time and wait for "continue"; update docs every stage (Work.md, flow.md, DECISIONS.md, WORKFLOW.md, PRD-as-built.md, AGENTS.md, CODE_WORKSPACE_PROGRESS.md).

## 3. Stack and architecture
- **Frontend:** React 18 + Vite 5 + TypeScript, hand-written CSS (WORKFLOW doc mentions Tailwind, but it is not in package.json). Monaco editor 0.57.0 loaded lazily on the IDE page only. Playwright is a dev-only dependency for screenshots and smoke tests.
- **Backend:** Python + FastAPI, pydantic schemas, SQLAlchemy.
- **Database:** SQLite today (`airgap.db`), Postgres + pgvector in the production Compose file.
- **Model server:** Ollama (`llama3.1:8b`), `keep_alive: 24h`, native on macOS for GPU use.
- **Sandbox:** Docker container (`python:3.13-slim`): no network, memory/CPU/pid limits, read-only filesystem plus scratch dir, non-root, no-new-privileges, removed after each run.
- **Packaging:** Docker Compose + Caddy reverse proxy on an `internal: true` network (full `docker compose up` not yet run).
- **Flow:** browser (React) -> FastAPI -> local model; database, sandbox and audit log behind the backend. IDE page is a separate full-window view reached by `#code`, lazy-loaded.
- **Ports in dev:** backend :8000, Vite :5173 (proxy routes include /workspaces, /features, /code).

## 4. Implemented features *(per as-built PRD, flow.md and tool reports)*
- Login (bcrypt, 30-minute JWT, 401/403 rules), seeded demo admin and employee accounts, Users page (create/remove users, per-user agent access matrix, per-user "Code workspace" grant).
- General chat: SSE streaming, stop/interrupt, edit/regenerate/copy, agent and model pickers, file attach (20k chars), saved history.
- Agents via slash commands (`/search`, `/run`, `/write`, `/delete`); risk tiers; per-user grants that replace role defaults; one shared executor path.
- Approvals (pending queue, history, requester can't self-approve).
- Documents and role-filtered search (RAG) with trigram-hash embeddings.
- Sandbox page and `/sandbox/run`.
- Audit log (hash chain, append-only on Postgres, admin viewer + CSV).
- Developer gateway: OpenAI-compatible `/v1/chat/completions` and `/v1/models`, `ag-` tokens (hashed), 20 req/min, model allowlist.
- **Code workspace (Nov 2026):** workspaces table and owner-only file API (lazy tree, read/write with `base_hash` and 409 conflicts, create/rename/delete, text-only UTF-8, size/file-count/depth limits, symlink-safe path helper); `code_workspace` feature grant + `/features/me`; separate IDE page with explorer/editor/chat panes, hash navigation, Monaco tabs, dirty tracking, Cmd/Ctrl+S, 409 conflict banner; separate code chat (`code_chats`/`code_messages`, `/code/chat` streaming, one stream per user, message size limit, model validation, context budget, @mentions read server-side, partial reply saved on Stop, labeled `[offline echo]` fallback, no tools or slash commands).
- **Hardening done 2026-11-18 *(tool-reported)*:** dead kind/workspace_id branch removed from `chat/router.py`; `run_code()` fails closed when Docker is unavailable (fallback is test-only); `startup_error` distinguishes "container didn't start" from "code failed"; egress test now strict; "Back to chat" confirms when tabs are dirty.

## 5. Interfaces, database and integrations (relevant specifics)
- **Key endpoints:** `/auth/login`, `/auth/users`, `/chat`, `/chats/{id}`, `/chat/models`, `/agents/*`, `/approvals/*`, `/documents/*`, `/sandbox/run`, `/audit`, `/v1/*`, `/workspaces/*`, `/features/me`, `PUT /features/grants/{username}`, `/code/chats`, `/code/chat`.
- **Tables:** users, roles, user_roles, agent_grants, chats, messages (kind/workspace_id columns exist, unused), runs, tool_calls, approvals, documents, document_chunks, api_tokens, audit_logs, workspaces, feature_grants, code_chats, code_messages (partial flag).
- **Env var names:** DATABASE_URL, LLM_BASE_URL, LLM_MODEL, EMBED_MODEL, JWT_SECRET, AIRGAP_MODE, SANDBOX_TIMEOUT_S, AGENT_WORKSPACE, WORKSPACES_ROOT, WORKSPACE_MAX_FILE_KB, WORKSPACE_MAX_FILES, WORKSPACE_MAX_PER_USER, WORKSPACE_MAX_PATH_LEN, WORKSPACE_MAX_DEPTH, CODE_CONTEXT_MAX_CHARS, CODE_HISTORY_MAX_MESSAGES, CODE_MAX_MESSAGE_CHARS (8000), CODE_MAX_STREAMS_PER_USER (1), CODE_UPSTREAM_TIMEOUT_S (30). The real JWT secret lives only in the local `.env` (value intentionally not recorded here).

## 6. Decisions and reasons
- Web UI first, desktop wrapper (Tauri/Electron) later, because company features assume one shared server.
- Orchestrator/router agent deferred until after the core features.
- IDE: first planned as a Chat|Code toggle inside the chat page; **superseded** (2026-11-16) because it broke the layout. Now a separate full-window page with its own code chat, so a bug in the IDE cannot break Chat.
- Code chat stored in new tables (not a `kind` column on existing chats) for zero risk to the working chat; a merge is possible later.
- IDE built with Monaco (local, lazy, no language services) instead of embedding code-server; full per-developer browser IDE is a later option.
- Workspace folders are named by uuid, never by user input; an admin cannot read workspace files; orphaned-workspace listing added to mitigate username reuse.
- Protected-file hash manifest is the gate for "untouched" files, but cannot catch behavioral breakage in allowed-edit files (e.g. App.tsx), so a manual click-through is required after any change there.
- Refresh-token design chosen (not yet confirmed built): short access token in memory + rotating refresh token in an httpOnly cookie, reuse detection, logout/revoke, absolute 8-hour lifetime.
- Git commits and `.gitignore`/DB-reset hygiene are deferred to the end (user decision).

## 7. Open bugs and risks
- **IDE page UI problems (reported 2026-11-18, unresolved):** no explorer pane visible, no add/create-file or upload UI, no workspace exists (dropdown shows "no workspace"), code chat panel unstyled with no composer, inconsistent top-bar sizing, status bar not visible. A fix-and-triage prompt was issued; its result has **not** been reported.
- **General chat reported as "not working properly"** (no detail given). Possibly related to the `chat/router.py` change; **UNVERIFIED** until triaged.
- Session: fixed 30-minute JWT forces re-login and could drop unsaved editor work; refresh tokens planned.
- Embeddings are a trigram hash (matches spelling, not meaning). PydanticAI is installed but not used; the model does not choose tools (humans type slash commands).
- `AIRGAP_MODE=local_only` enforcement in code is unverified. Default demo passwords exist (must be changed before any real use). Audit append-only enforcement exists only on Postgres.
- Docker Compose production stack never fully started; offline test from inside the container not yet run for real.
- On the general chat, pressing Stop may not save the partial reply (assistant message written only after the stream ends); **UNVERIFIED**.
- Admin-requested high-risk actions can need a second admin (requester can't self-approve); not tested.
- Dev database contains test debris (hundreds of `code_chats` rows); no data should be deleted until the end-of-project reset.
- All work is uncommitted and lives on one laptop; `.backups/` copies sit inside the project folder.
- Stale labels remain in `main.py` (old phase names).

## 8. Current status and next steps
- **Status:** all original build phases (0 to 9) done; code workspace stages 0 to 4 plus close-out and hardening reported complete by the tool (129 backend tests passing, 0 skipped; 37 smoke assertions passed; tsc and vite build clean) *(tool-reported)*. The IDE page UI and chat behavior then looked broken in manual use.
- **Next, in order:**
  1. Run the UI-fix/triage prompt and verify by hand: create a workspace, explorer toolbar (new file/folder/upload), edit and save, code chat reply, Stop and reload, general Chat unchanged.
  2. Refresh tokens (confirm whether the earlier prompt was ever run).
  3. Remaining hardening: force password change on first login, enforce `AIRGAP_MODE`, Postgres + migrations, real `docker compose up` and Wi-Fi-off test.
  4. "Agent feel" stage: AI edit proposals with diff and Accept/Reject, Run button through the sandbox.
  5. Real embedding model for documents; model-chosen tool calling through the same executor, grants, and approvals.
  6. Test the developer gateway with real tools (e.g. Continue, opencode).
  7. Portfolio polish (README, architecture diagram, demo video, resume bullets with measured numbers, honest limitations list).
  8. End-of-project hygiene, then commit: `.gitignore` additions (`*.db`, `*.sqlite*`, `.vite/`, vite timestamp `.mjs`, `.env.*` with `!.env.example`, decision on `frontend/e2e-shots/`), remove stray `frontend/frontend/` and `.vite/`, back up then reset and reseed the dev DB, change demo passwords, mask screenshots, set `JWT_SECRET` from the environment, optionally delete the Playwright browser cache (~586 MB).

## 9. Last updated and change summary
- **2026-11-19:** first consolidated baseline. Merged: original build state (as-built PRD 2026-10-08, learning log 2026-10-18), the Nov 16 to 18 code-workspace work, decisions made in chat, and open issues.

## 10. Uncertainties / unverified items
- Whether the refresh-token prompt was run.
- Outcome of the latest UI-fix/triage prompt; actual cause of the "chat not working" report.
- The report for the "Stage 5 automated close-out" was not seen (only its menu); the suite size moved 113 -> 122 -> 129 and the 113 -> 122 step is not explained here.
- Earlier reports said 51 protected files; the manifest actually has 49 (2 ghost deleted files).
- Whether the earlier "58 passed" (as-built PRD) vs "55 passed, 3 skipped" (learning log) difference is only the Docker skips.
- Production Compose behavior, offline proof, and real-world sandbox behavior on a company server.
- Playwright smoke-test results are the tool's; visual quality was not independently seen by Claude except the screenshots the user shared.
