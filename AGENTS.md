# AGENTS.md — short rules for AI coding tools

Read `docs/WORKFLOW.md` before any code. Rules:

1. One phase at a time. Do not start next phase until acceptance tests pass.
2. Tests first for security features (e.g. employee gets 403).
3. No outside network calls from app code. No CDN/fonts/analytics. All models via `LLM_BASE_URL`.
4. No secrets in code. Env vars only. Never log passwords/tokens/keys.
5. Never give agents or main backend broad Docker access in company mode. Sandbox via `backend/app/sandbox/` only.
6. One logical change per commit: `phaseN: short description`.
7. Unclear security requirement → stop, write question in `docs/DECISIONS.md`. Do not guess.
8. Don't build our own model/brain. Ollama/vLLM + one agent framework (see DECISIONS.md).
9. Workspace path safety: EVERY workspace file endpoint must resolve paths through the ONE shared helper (`backend/app/workspaces/paths.py::safe_resolve`). Reject absolute paths, `..`, null bytes, backslashes, empty segments, over-long/over-deep paths; resolve real paths (no symlink escapes); never follow or create symlinks; never put a user-supplied name in a path (folder = `WORKSPACES_ROOT/<uuid>`).
10. Protected files: ChatView.tsx and its chat-behavior imports, all existing CSS, `backend/app/{chat,auth,agents,approvals,documents,sandbox,gateway,tools}/*`, and all existing tests must not change without explicit user approval. Track with sha256 hashes before/after each stage (see `docs/CODE_WORKSPACE_PROGRESS.md`).
11. 2026-11-18: Approved protected-file exceptions: (1) `frontend/src/App.tsx` — route transition `code → ""` sets the Chat tab; (2) the user's "Fix carried findings" choice — `backend/app/chat/router.py` (dead kind fields removed), `backend/app/sandbox/run_code.py` (fail closed + `startup_error`), `backend/tests/test_spike.py` (strict egress), `frontend/src/views/SandboxView.tsx` (copy only). Hashes before/after: `.backups/ide-1794942292-verify/`, `.backups/hardening-1795015350/`, and `docs/CODE_WORKSPACE_PROGRESS.md`. Every other protected file still requires explicit approval.
