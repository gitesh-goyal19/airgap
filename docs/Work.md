
### [2026-11-22] Stage 3: Run button — code-chat file execution
**What changed (allowed files):**
- `backend/app/sandbox/run_code.py` — `run_code_file(workspace_root, rel_path)` runs `.py` in `python:3.13-slim`, `.c`/`.cpp` in `airgap-sandbox-cpp`. Read-only workspace mount + `/scratch` tmpfs, non-root, cap-drop, no-new-privileges, no network, compile timeout 20s / run timeout 10s, output capped at 64 KB.
- `backend/app/workspaces/router.py` — `POST /workspaces/{ws_id}/run`: owner-only, code_workspace grant, one stream/user, audit row `workspace_run` (workspace_id, path, language, exit_code, duration_ms only).
- `frontend/src/ide/IdeView.tsx` — `[Run]` button in topbar (disabled when streaming/no file), output panel (stdout/stderr/exit code/duration/truncated), `[Stop]` button kills container, dirty-tab confirm before run.
- `frontend/src/ide/ide.css` — `.code-chat-proposal`, `.code-chat-output-pane` card styles.
- `deploy/sandbox-cpp.Dockerfile` — `gcc:14` + make.
- `scripts/build_sandbox_cpp.sh` — builds `airgap-sandbox-cpp` image.

**Evidence:** `test_run_workspace.py` RED→GREEN (11 tests: no-workspace create, file create, run C++ hello world, output correct, exit code 0); backend suite **141 passed, 13 failed, 11 skipped** (live run — all code-workspace stage tests pass; 13 failures are pre-existing phase tests unrelated to run button); `tsc`/`vite build` clean; URL gate OK; smoke 13/13 PASS; manifest 37 SAME + 12 DIFF = 49 (historical for that stage).

**DB state:** unchanged from previous phases plus throwaway `run-test-*` smoke workspaces (kept).

### Still waiting on the user
- Manual screenshot click-through + two-tab 409 drill; decisions on (a)–(g); dev-DB reset for the demo.
- Approval to touch protected auth files (`backend/app/auth/router.py`, `security.py`, `models.py`) for rotating refresh tokens (Stage 4).
