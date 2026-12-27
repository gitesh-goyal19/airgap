# airGap: Product Requirements Document (as-built, 2026-10-08)

*What was actually built, for whom, and how it behaves. Companion docs: `docs/WORKFLOW.md` (build order), `docs/DECISIONS.md` (dated decisions). All phases in the tracker read `[x]`.*

## 1. One-line summary

airGap is a self-hosted AI chat + agent platform that runs entirely on a company's own hardware: employees chat with a local model and run governed tools (docs search, sandboxed Python, workspace files) from the chat box, while admins control who may use what, approve risky actions, and review an append-only audit trail. No data leaves the building.

**Problem:** companies want AI help but cannot paste confidential data into cloud AI. Personal tools give private chat, but not the *control and proof* a company needs: who used what, who approved risky steps, and a tamper-evident record.

**Explicitly not built:** our own model or agent "brain" (Ollama + local open model), SSO, cloud-model mode, desktop wrapper.

## 2. Users and roles

Only two roles exist. There is no manager role (removed everywhere: seed retires it, `VALID_ROLES = {"admin", "employee"}`, creating a `manager` user returns 400).

| Role | Can do |
| --- | --- |
| **Admin** | Everything: chat, all agents, create/remove users, per-user agent grants, approve/reject risky actions, upload documents, view audit log + export CSV, clear approval history |
| **Employee** | Chat + only the agents an admin enables for them (default: docs + code); search documents their roles allow; run low/medium-risk tools; request (never approve) high-risk actions |

Seeded accounts: `admin/admin123`, `employee/employee123`. Passwords bcrypt-hashed, never stored or logged in plain text. Login returns a 30-minute JWT; every endpoint requires it (no token → 401, wrong role → 403, expired → 401).

## 3. Feature catalogue (as-built)

### 3.1 AI chat (the home screen)
- Full-screen ChatGPT-style thread: hero with suggestion chips on empty state, user bubbles right-aligned, assistant replies with avatar + timestamp, auto-scroll, streaming typewriter effect with caret.
- Composer bar (per design mock): `＋` new chat · `📎` attach a text file (inlined as a code block, 20k chars max) · **Agent ▾** picker · **Model ▾** picker · send `↑`.
- Enter sends / Shift+Enter newline. Partial streaming state shows "thinking…".
- **Stop:** while generating, send becomes `■`; stopping keeps the partial reply, no error.
- **Interrupt:** typing + sending mid-reply aborts the current answer, keeps its partial text, and sends the new message in correct order. Placeholder hints "Type a follow-up to interrupt…".
- **Hover actions** (invisible until hover, same button language): every message has copy (→ ✓ feedback); user messages have edit-**inline** (bubble becomes editor, Save & resend rewrites history from that point, Esc cancels); latest AI reply has rewrite (= regenerate).
- History persisted server-side (`chats`/`messages`); reload-safe. Model served warm: first token ~0.6s (was 10.3s before `keep_alive: 24h` fix); steady ~7 tok/s on the dev Mac (hardware ceiling, see §7).

### 3.2 Agents folded into chat (no Agents page)
Three agents, each a permission bundle of tools:

| Agent | Tools | Risk | Default access |
| --- | --- | --- | --- |
| **docs** | `docs_search` | low — runs immediately | admin + employee |
| **code** | `run_python` (sandbox) | medium — runs immediately | admin + employee |
| **files** | `write_file`, `delete_file` (workspace-bounded) | high — pauses for approval, never executes inline | admin only |

Run from chat via slash commands: `/search <query>` · `/run <code>` · `/write <path>` + newline + content · `/delete <path>`. Unknown `/commands` fall back to normal LLM chat. Usage mistakes return a usage hint as the reply. Tool results render as formatted chat messages (matches with sources, exit code + stdout/stderr blocks, or "⏳ needs admin approval — request #N"). The old Agents test console was deleted; `POST /agents/{id}/run` API remains (same grant/approval/audit path via shared `agents/executor.py`).

### 3.3 Per-user agent grants (admin assigns, employee obeys)
- `agent_grants(username, agent_id)` rows form an explicit per-user allow list that **replaces** role defaults when present; no rows → role defaults apply.
- Admin UI: Users → Agent access matrix with instant-toggle checkboxes, `custom`/`default` badge, reset-to-defaults. All changes audited (`agent_grants_updated`).
- Enforcement everywhere with the same message: catalog flags (`GET /agents/catalog` → `allowed` true/false), chat picker shows ungranted agents as `(disabled)` (whole picker disabled with "No agents enabled" if none), denied commands/endpoint calls fail closed ("ask an admin"), nothing executes, denial audited.

### 3.4 Approvals (pending queue + manageable history)
- High-risk tools create an `approvals` row (`pending`) and pause the run (`awaiting_approval`). Admin (never the requester, never the requester's own request) approves (executes + returns result) or rejects (run marked rejected) from Approvals → Pending queue, with a live sidebar badge.
- **History tab:** decided approvals list with per-row delete, delete-selected (checkboxes), and clear-all-decided. Pending rows are protected (must be decided first). Endpoints: `GET /approvals?status=pending|approved|rejected|decided|all` (default `pending`), `DELETE /approvals/{id}` (decided-only), `POST /approvals/clear-history`. All admin-only, all audited (`approval_deleted`, `approval_history_cleared`).

### 3.5 Users (admin only)
List with role pills, "you" marker, live filter; create user (username + password ≥4 chars, role employee/admin); remove any user except self (join rows cleaned so names are reusable); per-user agent access matrix (§3.3). Employee access → 403 everywhere.

### 3.6 Documents & private RAG
Upload (`.txt/.md/.pdf`, admin only) with allowed-roles; chunked + embedded locally; search is role-filtered in the query **before** the model sees text; answers cite source names. `/search` in chat uses the same path. Document text is untrusted: it can never grant tools or skip approvals.

### 3.7 Sandbox
`run_code()` in locked-down containers (no network, memory/CPU/pid limits, read-only FS + scratch dir, non-root, no-new-privileges, removed after run; subprocess fallback when Docker absent). Sandbox page for manual runs. Proven: HTTP egress fails, host files unreadable, infinite loops time out, memory hogs killed.

### 3.8 Audit log (admin only, append-only)
Every login (success/failure), chat request, tool call, approval request/decision/deletion, user create/delete, grant change, token event is recorded with hash-chained rows (`prev_hash`/`row_hash`, GENESIS start). Viewer with user/action filters + CSV export. App DB user has INSERT/SELECT only.

### 3.9 Developer gateway
OpenAI-compatible `POST /v1/chat/completions` (streaming) + `GET /v1/models`, per-user API tokens (shown once, stored hashed, revocable), 20/min rate limit, per-role model allowlist, audited with metadata.

### 3.10 Models
`GET /chat/models` lists locally-served Ollama models (fallback: env default); per-message `model` override; today one model (`llama3.1:8b`, 100% GPU); new pulls appear in the picker automatically.

## 4. Main API summary

| Method + path | Who | Purpose |
| --- | --- | --- |
| `POST /auth/login` | anyone | JWT |
| `GET/POST /auth/users`, `DELETE /auth/users/{u}` | admin | user admin |
| `POST /chat` (`message`, `chat_id?`, `model?`) | any user | streamed chat + slash commands |
| `GET /chat/models`, `GET /chats/{id}` | any user | model list, history |
| `GET /agents`, `GET /agents/catalog`, `POST /agents/{id}/run` | by grant | list/run agents |
| `GET/PUT /agents/grants[/{username}]` | admin | per-user agent assignment |
| `GET /approvals?status=`, `POST /approvals/{id}/approve\|reject`, `DELETE /approvals/{id}`, `POST /approvals/clear-history` | admin | approvals + history |
| `POST /documents/upload`, `POST /documents/search` | upload: admin; search: by role | RAG |
| `POST /sandbox/run` | any user | isolated Python |
| `GET /audit`, `GET /audit/export` | admin | audit + CSV |
| `POST /v1/tokens`, `POST /v1/chat/completions`, `GET /v1/models` | token | developer gateway |

## 5. Data model (SQLite today, Postgres-ready)

`users`, `roles`, `user_roles`, `agent_grants` (username, agent_id), `chats`, `messages`, `runs` (running/awaiting_approval/completed/failed/rejected), `tool_calls`, `approvals` (pending/approved/rejected + decider/decided_at), `documents`, `document_chunks` (embedding text), `api_tokens` (hash + revoked), `audit_logs` (time, user, action, details, prev_hash, row_hash).

## 6. Security design (enforced, tested)

- bcrypt passwords; 30-min JWT; role/grant check on every endpoint; 401/403/expired covered by tests.
- High-risk tools never execute inline; requester can never self-approve; docs retrieval filtered pre-LLM; doc text untrusted.
- Sandbox: no-net, limits, non-root, removed after run; backend never gets broad Docker access in company mode (separate runner).
- Audit append-only (INSERT/SELECT) + hash chain; no secrets in code (env only); no outside network calls from app code (no CDN/fonts/analytics; all models via `LLM_BASE_URL`).

## 7. Non-functionals (measured 2026-10-08, dev Mac)

- 88/88 backend tests pass (`backend/tests/`: 58 original + 30 `test_workspaces.py`); `tsc` + `vite build` clean; `scripts/check_no_external_urls.sh` passes on src and dist.
- Chat first token ~0.6s warm (`keep_alive: 24h`); cold load was 10.3s before the fix.
- Steady generation ~7 tok/s (llama3.1:8b, 100% GPU, 16GB unified memory) — hardware ceiling; faster via smaller model or fewer background apps.
- Works with Wi-Fi off (LLM echo fallback keeps UI flows testable; model/sandbox documented offline).

## 8. Out of scope / roadmap

Router/orchestrator agent, SSO, Tauri desktop wrapper, per-developer workspace containers, encrypted storage, optional cloud-model mode with redaction, multi-server, vLLM concurrency path. (Monaco IDE now IN scope — see §10.)

## 9. Glossary (short)

**RAG** (search docs, then answer from them) · **Sandbox** (locked-down code runner) · **Approval** (human gate before risky tools) · **Grant** (per-user agent permission replacing role defaults) · **RBAC** (permissions from role) · **JWT** (short-lived login token) · **SSE streaming** (reply arrives word by word) · **Append-only audit** (writable, never editable) · **keep_alive** (keep model weights in GPU memory) · **base_hash** (sha256 of the file version the client edited; mismatch → 409 with the current hash) · **Workspace** (user-owned code folder under `WORKSPACES_ROOT/<uuid>/`; the display name never appears in a path).

## 10. Code workspace (as-built through Stage 3)

**Status:** Stages 1–4 implemented and VERIFIED (Phase 4 + Phase 5 complete, 2026-11-18). Stage 4 = separate code chat: per-workspace `code_chats`/`code_messages` tables, `GET/POST /code/chats`, `POST /code/chat` (413 >8000 chars, 429 one stream per user, 30 s timeout, mentions + open-file context, `[offline echo]` fallback, file contents declared DATA in the system prompt), safe React text rendering with Copy/Insert (Insert never saves), audit without content. Verified by 113 backend tests, `SMOKE_OFFLINE=1 node scripts/ide_smoke.mjs` (36 checks, 0 console errors, 0 external requests) and `scripts/security_phase5.py` (30/30: traversal, symlink, cross-user 403/404, 413/422/429, audit hash chain, chat isolation, sandbox egress). Known open items: 4 Phase-2 findings awaiting approval; no unsaved-changes prompt on Back-to-chat. The earlier "Chat|Code toggle on the chat page" design was DROPPED — the Code page is a SEPARATE full-window IDE at `#code`, reached via a sidebar link, never a segmented toggle. Legacy `chats.kind`/`chats.workspace_id` columns and dead logic in `chat/router.py` remain in place but unused (protected files).

**Problem:** employees need a development environment inside airGap — browse, edit, and (later) chat about code without leaving the platform, with company control and audit intact.

**Stage 1 — workspace backend:** `workspaces(id uuid4-hex PK, owner, name, created_at)` + `feature_grants(username, feature)` tables; every path resolves through ONE shared helper (`workspaces/paths.py::safe_resolve` — rejects absolute/`..`/null-byte/backslash/empty/over-long paths and symlink escapes; user-supplied names never appear in paths). Endpoints: workspace CRUD, one-level lazy `tree`, `GET/PUT file` (atomic write; `base_hash` mismatch → 409 + `current_hash`), `entry` create/rename/delete. `GET /features/me`, admin-only grant toggle in Users (audited). 30 tests-first tests; suite 88.

**Stage 2 — IDE page shell:** hash routing (`""` = main shell, `#code` = IdeView via `React.lazy` — ide.css ships as its own chunk, never loaded on Chat); explorer with lazy tree, new/rename/delete with dirty-file confirmation; resizable splitters persisted as `ide.*` localStorage prefs (UI prefs only).

**Stage 3 — Monaco editor (local/offline):** `monaco-editor` from npm only — dynamic `import()`, tokenizers-only contributions (12 languages; no language services/IntelliSense workers), editor worker via Vite `?worker`, custom theme from CSS vars. One model per open tab (per-file undo; disposed on close — no leaks); dirty state via alternative version ids; Cmd/Ctrl+S (preventDefault) → `PUT` with `base_hash`; 409 conflict banner (Reload = discard, Overwrite = re-hash then save, Cancel); 413/415 render read-only message panes; `beforeunload` while dirty; status bar (language, Ln/Col, selection, saved/unsaved). Monaco + worker ship as separate chunks fetched only on `#code`; main bundle unchanged. Offline gate: `scripts/check_no_external_urls.sh` passes on src and dist; Playwright smoke (`scripts/ide_smoke.mjs`) proves admin create/edit/Cmd+S round-trip to the backend, employee gated flow, zero external-origin requests, zero console errors.

**Endpoints affected:** `GET /features/me` (link + route gate: admins always, employees by grant); all workspace endpoints above. No chat-behavior files changed.
