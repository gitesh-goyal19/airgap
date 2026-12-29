ROLE
You are finishing the airGap project and preparing it for a public GitHub release.
Work in stages. First action: save this ENTIRE message verbatim to
docs/FINISH_PLAN.md and create an empty docs/HANDOFF.md. Those two files are the
source of truth. If your context is long or you are unsure of the state, re-read
them and verify with read-only commands instead of guessing. Then start Stage 0.

WORKING RULES
1. One stage at a time. Inside a stage keep working until it is done: do not stop
   after each command and do not ask permission for sub-steps. Stop only at the
   stage gate and wait for my "continue".
2. Stage report (max 40 lines, plain lines, NO markdown tables): STAGE n; every
   file as "CHANGED|NEW|DELETED path - reason"; backend suite totals
   (passed/failed/skipped); names of new tests; tsc, vite build, URL gate;
   Playwright scripts run and results; everything "not run" with the reason; open
   risks; "[YOU]" actions I must do. Then write the same into docs/HANDOFF.md
   together with the next stage name. Then STOP.
3. Evidence only. Never write "pre-existing", "environmental" or "flaky" without
   the failing output AND proof (the same failure against the untouched backup).
   A failing test is a bug until classified. Never delete or weaken a test to get
   green without telling me.
4. Backups: before editing any file, copy it to ~/airgap-backups/<stage>/ (outside
   the repo) and verify sha256 per file. Never hide errors (no 2>/dev/null).
5. Tests first: show RED for the right reason, then implement, then GREEN. Tests
   use the temp DB from conftest, never airgap.db.
6. No new dependencies except those a stage names (Alembic in Stage 5). No
   external network at runtime. The URL gate stays clean.
7. The protected-manifest rule is lifted for this finishing phase, but every
   changed file must appear in the stage report with a reason.
8. No state-changing git until Stage 11 (read-only git status/diff/log is fine).
9. Never print or store secrets (passwords, JWT secret, tokens, cookies) in logs,
   reports, docs or audit rows.
10. Keep the element selectors the Playwright scripts use. Any script that mocks
    a route must register it before goto and fail loudly if nothing was
    intercepted.
11. If something in this plan is wrong or impossible, say so in the stage report
    and propose the smallest alternative. Never skip silently.

STAGE 0 - Truth and baseline
- Run the full backend suite. A recent report said 141 passed, 13 failed, 11
  skipped; an earlier verified one said 156 passed. Explain the difference. For
  EVERY failed or skipped test: name, one-line root cause, class (real bug / test
  bug / environment), proof. Fix real and test bugs. Skips are allowed only for a
  missing Docker image or an unconfigured Postgres, with a clear message.
- Verify each claimed feature exists by running its tests: refresh tokens
  (test_auth_refresh.py, 11), Run button (test_run_workspace.py, 11 named: path
  escape, nonexistent file, unsupported extension, non-owner 404, workspace
  unchanged, audit row, C++ hello world, C++ compile error, loop timeout, 64KB
  truncation, network blocked), audit lock (test_audit_chain.py, 6), proposal
  cards and edit-with-diff tests, chat restore tests. Say what is missing.
- Run the Playwright scripts (uifix_verify, ide_smoke, agent_feel_smoke,
  agent_feel_fixed_reply, chat_history_probe) and fix real failures.
- Inventory: stray files (sandbox/run_code.py.bak, frontend/frontend/, .vite, *.bak,
  *.orig, e2e-shots), git status counts (modified/untracked/deleted), sizes of
  .backups/ and any Playwright browser cache. Confirm the deleted Chat.tsx and
  AgentsView.tsx were intentional.
- Docs-vs-code: list claims in README/WORKFLOW/PRD that do not match package.json,
  requirements or code (e.g. Tailwind, Postgres vs SQLite). Fix them in Stage 9.
- Create scripts/verify_all.sh: backend suite, tsc, vite build, URL gate and the
  Playwright scripts that need no live model; prints plain PASS/FAIL lines. Use it
  at every gate.

STAGE 1 - Data isolation (the known chat bug plus a full sweep)

BATCH T - Program input and output
T1. The stdin box must always be visible (never cut off): label "Program input,
    one value per line", placeholder "3" newline "4", kept per tab while the tab
    is open. If stdin is empty and the source contains cin >>, input(, scanf,
    getline or fgets, show a hint above the output: "This program reads input.
    Type values in Program input, then Run." Do not block Run.
T2. Output panel: preserve whitespace and newlines (pre-wrap), stdout and stderr in
    different colors, exit code and duration, Copy and Clear buttons.
T3. Chat display: do not show the language word or the "// path:" line inside the
    code block (show the file name in the block header instead); do not render an
    empty code block; check horizontal overflow at 1440x900 and 900x700 so
    nothing is cut off at the right edge (topbar user name, chat header buttons).
T4. Tests: sum.cpp with stdin "3\n4\n" prints "Sum: 7"; empty stdin shows the
    hint; a Playwright check on the layout with getBoundingClientRect (no element
    wider than the viewport).

BATCH A - Automatic file creation (opt-in)
A1. Setting "Auto-create files" in the code chat header, default OFF, per user.
    Server policy CODE_AUTO_APPLY=allowed|disabled (default allowed in dev),
    exposed via /features/me. If disabled, the toggle is hidden AND the server
    rejects auto requests with 403.
A2. When ON and a reply has finished completely (closing fence present, not
    stopped, not truncated): every proposal with a NEW path is created
    automatically through the existing write path (PUT ...?from_proposal=1&auto=1).
    Max 5 files per reply (a notice if more). Existing paths are NEVER overwritten
    automatically: they keep the diff card. A second toggle "Auto-apply edits"
    (default OFF) may apply edits only after taking a snapshot and offering Undo.
A3. Safety: same safe_resolve; reject hidden paths and dotfiles (.env, .git),
    paths outside the workspace, binary or executable extensions, anything over the
    size limit; a 409 falls back to the card. Never auto-create from a file the
    user only @mentioned (only from the assistant reply).
A4. Idempotency: proposals are keyed by message id + proposal index. Reload,
    history reopen, regenerate and stream retry must NOT create files again. Persist
    the applied state.
A5. UI: after auto-create show one compact line per file: "Created src/sum.cpp
    [Open] [Undo]". The first created file opens in the editor and the explorer
    refreshes. Undo deletes the file only if it is unchanged since creation.
A6. Audit: reuse the proposal-accepted action with source=auto, workspace_id and
    path only. Never content.
A7. Tests: toggle off creates nothing; on creates the file without a click exactly
    once; reload does not recreate; truncated or stopped reply creates nothing; 6
    proposals create 5; existing path is not overwritten; ".env" and "../x" are
    rejected; Undo works only for an unchanged file; policy disabled hides the
    toggle and returns 403 for auto=1; audit row has no content; another user cannot
    auto-create in my workspace.
A8. Playwright (fixed reply, no live model): toggle on, reply with two files, both
    appear in the explorer without a click, open and run sum.cpp with stdin.

BATCH A2 (OPTIONAL, only if time): "Auto-run and fix" toggle, default OFF. After an
auto-created runnable file, run it in the sandbox with the stdin box content, send
stdout/stderr (max 4 KB) back to the model as a message, let it fix the file, max 3
rounds, a Stop button, every round visible in the chat. Say plainly in the report
that the 8b model is unreliable at this.

GATE BATCH: verify_all.sh all PASS, update docs, commit locally, report, then
continue to the next batch.

STAGE 1 - Data isolation (the known chat bug plus a full sweep)
- Chats get an owner column (username, indexed), set on create. GET /chats lists
  only the caller's chats. GET /chats/{id}, POST /chat with an existing chat_id,
  edit/regenerate/delete: foreign or missing chat = the same 404. Legacy chats
  with owner NULL are invisible to everyone (note in DECISIONS.md; the dev DB is
  reset in Stage 10). Admins have no access to other users' chat content (audit
  only). Dev SQLite gets an idempotent ALTER that uses the engine URL, not a
  hardcoded ./airgap.db.
- IDOR sweep: print the app's full route table. For every route that takes an id
  or returns user-scoped data (chats, code chats, workspaces and files, runs,
  approvals, documents and search, gateway tokens, agent grants, users) write a
  test that user B cannot read, change or delete user A's object, and that role
  rules hold (employee cannot reach admin routes). Fix every gap. Report the route
  table as plain lines "METHOD path - verdict".
- Gateway tokens: hashed at rest, shown once, revocable, owner-scoped. Test it.

STAGE 2 - Auth hardening
- AIRGAP_MODE=dev (default for tests and smoke scripts): demo users, no forced
  password change. AIRGAP_MODE=production (compose default): no demo users. If no
  user exists, create admin from ADMIN_INITIAL_PASSWORD (required, >=12 chars,
  never logged) with must_change_password=true.
- must_change_password: every endpoint except /auth/login, /auth/refresh,
  /auth/logout, /auth/change-password and /health returns 403
  {"code":"password_change_required"}. POST /auth/change-password needs the
  current password and a new one (>=12 chars, not the username, not the old one)
  and revokes all refresh families. Add a minimal forced-change screen in the
  current style. Admin-created users and admin password resets also set the flag.
- Production refuses to start if JWT_SECRET is missing, a known default or <32
  chars.
- Login throttling: 5 consecutive failures per username+IP = 15 minutes of 429
  with Retry-After. Audit login_failed with the username only. A success resets
  it. Same message for unknown user and wrong password.
- Cookie Secure=true in production, CSRF header kept, CORS limited to the app
  origin (no "*"), request body size limits on all POST routes.
- Security headers in Caddy AND a FastAPI middleware: CSP (default-src 'self';
  script-src 'self'; style-src 'self' plus 'unsafe-inline' only if Monaco needs
  it; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data:;
  frame-ancestors 'none'), nosniff, Referrer-Policy no-referrer, minimal
  Permissions-Policy, X-Frame-Options DENY. Prove with Playwright that login,
  chat, IDE and Monaco still work under the CSP with zero console violations.
- A test per item above.

STAGE 3 - Air-gap enforcement
- One outbound HTTP wrapper module. All backend HTTP calls (LLM, embeddings) go
  through it. In AIRGAP_MODE local_only/production the app refuses to start if
  LLM_BASE_URL or EMBED endpoint host is not loopback, RFC1918, *.internal, a
  compose service name or in ALLOWED_HOSTS.
- Static tests: no requests/httpx/urllib/aiohttp/socket usage outside the wrapper;
  no http(s) host strings in frontend src or dist except localhost (extend the URL
  gate).
- Runtime test with a mocked resolver: an external host in LLM_BASE_URL fails
  startup.

STAGE 4 - Audit integrity
- Wire backend/app/audit/verify.py into a new admin endpoint GET /audit/verify
  (recomputes every hash, returns ok plus problem ids and reasons, never row
  contents). Add a "Chain verified / N problems" badge to the Audit page and the
  verify result to the CSV export. Verify once at startup and log the result.
- Optional keyed hashes: if AUDIT_HMAC_KEY is set, row_hash = HMAC-SHA256(key,
  prev|user|action|details), else plain SHA-256 with a startup warning. verify uses
  the same function. Tests: tamper detection both modes; a DB writer without the
  key cannot produce rows that verify. The key lives in env/secret file, never in
  the DB. Document the limit: someone with DB write access AND the key can forge.
- Keep the 2 known dev forks out of tests; the dev DB is reset in Stage 10.

STAGE 5 - Postgres, migrations, CI
- Add Alembic (the only approved new dependency). Baseline revision from the final
  models; remove the hardcoded-sqlite migration helpers. Fresh installs run
  migrations at startup (production) or create_all (dev/tests).
- conftest: TEST_DATABASE_URL selects the database; default temp SQLite.
- [YOU] docker pull pgvector/pgvector:pg16 while online. Run the FULL suite against
  Postgres, including test_audit_chain.py with 4 processes (this proves the
  advisory-lock branch, so far "not run"). Confirm the REVOKE UPDATE/DELETE role
  setup with a test that the app role cannot UPDATE or DELETE audit_logs. Confirm
  document search works on Postgres.
- .github/workflows/ci.yml: backend tests (SQLite temp DB; Docker-dependent tests
  skip with a message), a Postgres service-container job, frontend tsc + vite build
  + URL gate. No secrets needed.

STAGE 6 - Packaging and offline proof
- docker compose: postgres, backend, caddy serving the built frontend, internal
  network (internal: true), healthchecks, named volumes, non-root users, .env.example
  with placeholders only.
- LLM reachability: on the Mac, Ollama runs natively on the host. Provide a tiny
  egress-limited bridge service (proxy only to host Ollama) and set LLM_BASE_URL to
  it. Document the Linux/GPU variant (Ollama or vLLM as a service on the internal
  network). 
- Sandbox in compose: decide and document how the backend starts sandbox
  containers. Preferred: a separate minimal runner service is the only component
  with Docker access, called over the internal network with its own token. If that
  is too large, ship with the Docker socket mounted and state the risk (root-
  equivalent on the host) prominently in SECURITY.md.
- scripts/offline_proof.sh, with plain PASS/FAIL: from inside the backend container
  an external HTTPS request and an external DNS lookup both fail; the sandbox
  container has no network; a Playwright run against the compose stack records every
  request and shows zero non-local hosts.
- [YOU] run `docker compose up` fresh, switch Wi-Fi off, log in, chat, upload a
  document, run code, approve an agent action; record a 60-90 s screen video.
- Backup and restore scripts for the database (pg_dump/restore) with a restore test.

STAGE 7 - Close-outs, gateway, benchmarks
- Verify the 4 carried findings are fixed with proof and close them in DECISIONS.md:
  dead kind/workspace_id branch in chat/router.py; sandbox silent subprocess
  fallback (must fail closed); run_code startup-vs-runtime failure shape; loose
  isolation-test assertion.
- Gateway: test /v1/models and streaming /v1/chat/completions with curl, token
  auth, the 20 req/min limit and the model allowlist. Write the config snippet for
  Continue and opencode pointing at the gateway. [YOU] try it from opencode.
- scripts/bench.py -> docs/BENCHMARKS.md with machine specs and date: time to first
  token and tokens/s for llama3.1:8b through /chat (n=10); sandbox cold-run latency
  python and C++ (n=20, p50/p95); audit writes/s single-writer and 8 writers;
  document search latency; final test counts. Resume numbers come only from this
  file.

STAGE 8 - OPTIONAL UI redesign (skip unless I say "do UI")
Impeccable design skill (npx impeccable install --providers=opencode, then
/impeccable init, critique, audit, polish). Visual changes only, no behavior
change, self-hosted .woff2 fonts only, no CDN, WCAG AA, keep Playwright selectors,
before/after screenshots, all verify_all.sh checks stay green.

STAGE 9 - Docs, screenshots, legal
- README.md: one-line pitch; CI badge; masked hero screenshot; why; features;
  architecture (Mermaid diagram); security model (each claim names the test that
  proves it); threat model and KNOWN LIMITATIONS (honest: no secret key unless
  AUDIT_HMAC_KEY is set, SQLite has no append-only protection, Docker-socket risk
  if applicable, small-model code quality, trigram embeddings, no model-chosen tool
  calling, single-node only, not independently audited); quickstart for dev;
  production compose; offline proof; configuration (env var names only); testing
  via verify_all.sh; benchmarks; roadmap; licenses. Only claims verified in code.
- docs/ARCHITECTURE.md, SECURITY.md (reporting, model, limits), DEPLOYMENT.md,
  DEMO.md (3-minute script), BENCHMARKS.md, DECISIONS.md, THIRD_PARTY_NOTICES.md
  (note that Llama 3.1 weights are not included and have their own license),
  CONTRIBUTING.md (short), LICENSE (MIT unless I say otherwise).
- Move internal working files (Work.md, flow.md, AGENTS.md,
  CODE_WORKSPACE_PROGRESS.md, PRD-as-built, learning logs) into docs/dev-log/.
- Final screenshots with Playwright into docs/screenshots/ (<=8 files, 1440x900,
  compressed) using seeded FAKE data only. No real names, emails, tokens or
  absolute paths such as /Users/<name> anywhere in the repo, docs or images.

STAGE 10 - Hygiene, reset, scan
- .gitignore: *.db, *.sqlite*, .env and .env.* (except .env.example), .vite/, vite
  timestamp .mjs, node_modules, dist, __pycache__, .venv, workspaces_data/,
  frontend/e2e-shots/, .backups/, *.bak, *.orig, playwright browser cache, tool
  folders (.impeccable, .opencode, .claude, .cursor), IDE files.
- Remove strays (frontend/frontend/, run_code.py.bak, .vite). Move .backups/ and
  the old DB to ~/airgap-backups-archive (do not delete). No file >5 MB tracked.
- Dev DB reset: back up airgap.db, delete it and workspaces_data, reseed demo
  data in dev mode, run verify_all.sh and one smoke script, then run verify_chain:
  expect 0 problems. [YOU] optionally delete the Playwright browser cache (~586 MB).
- Generate a new JWT secret instruction (openssl rand -hex 32) in .env.example;
  the real .env stays untracked.
- scripts/prepush_scan.sh: grep the working tree AND `git log --all -p` for secret
  values, "password=", ag- tokens, BEGIN PRIVATE KEY, API keys, .env/*.db files,
  emails, phone numbers and /Users/<name>. Print every finding. If the history
  contains a secret: STOP and propose a history rewrite; do not proceed without my
  approval.

STAGE 11 - Git and GitHub
- [YOU] create an EMPTY private GitHub repo named airgap and give me the URL.
- Check git user.name/user.email (do not change global config; ask me).
- Propose a commit plan as plain lines (paths per commit, conventional messages):
  chore (gitignore, license, env example); feat(backend) core and security;
  feat(code-workspace) API, IDE, code chat; feat(sandbox) run button and images;
  feat(deploy) compose, caddy, alembic; test; docs; ci. Wait for my "go commits".
- Then commit in that order. Run scripts/verify_all.sh and scripts/prepush_scan.sh
  on the final tree. Create annotated tag v1.0.0 and docs/RELEASE_NOTES_v1.0.0.md.
- Print the exact push commands and STOP. Push (main and tags, never force) only
  after I type "push".
- [YOU] after the push: check that CI is green, add repo description and topics,
  review every file on GitHub while the repo is private, then make it public.

DEFINITION OF DONE
Full backend suite green on SQLite and Postgres; verify_all.sh all PASS; offline
proof PASS; no cross-user data access in the IDOR sweep; production mode refuses
weak config; audit verify endpoint works and the chain is clean after the reset;
README claims all backed by tests; no secrets or personal paths in files or
history; CI green; v1.0.0 pushed.