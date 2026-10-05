# docs/DECISIONS.md — Phase 0 findings (draft, updated as spike completes)

## 2026-10-06 — Phase 0 spike (DONE, with one blocker)
- Hardware: Apple M4 10-core GPU, 16GB unified memory, macOS 15.6.1. Python 3.13.2, Node v24.19.0, Homebrew 5.1.0.
- Ollama 0.35.1 installed via brew, service started. Model: `llama3.1:8b` (~4.9GB). Tool-call test: **10/10 PASS** (calc_add, via /api/chat tools, 2026-10-06).
- Sandbox: `backend/app/sandbox/run_code.py` + `backend/tests/test_spike.py` → **2 passed, 1 skipped** (venv pytest, 2026-10-06). Timeout kill proven locally; Docker egress test SKIPPED — Docker Desktop not installed on this Mac.
- Network `internal:true` test: BLOCKED (needs Docker). Do not claim Phase 8 offline proof yet.
- Competitor scan (2026-10-06, web):
  - Odysseus (AGPL, localhost-first): bcrypt + 7-day sessions + TOTP, admin vs non-admin tool matrix (shell/python/files/email/MCP admin-only), untrusted-content wrapper + taint + exact single-use approvals (Aug 2026 hardening). KNOWN GAP #1: no shell/filesystem sandbox — tools run as app user. Gap we exploit: Docker sandbox with no-net + RO + limits. Ref: odysseusai.dev/security, /agent-security, SECURITY.md, THREAT_MODEL.md.
  - Open WebUI: RBAC = Roles (admin/user/pending) + additive Permissions (no deny) + Groups (permission-groups vs sharing-groups) + per-resource ACLs + Preview Access. Gap we exploit: private RAG with role filter in SQL before LLM + append-only audit + approvals for high-risk tools. Ref: docs.openwebui.com RBAC/permissions/roles.
- Agent framework: **PydanticAI** (type-safe, FastAPI-native, minimal scope for 3-tool MVP). LangGraph deferred to router/orchestrator roadmap. Switch cost is isolated behind `backend/app/agents/` runner interface.
- Open questions: Docker Desktop install (user action needed on Mac — `brew install --cask docker` + launch)? Confirm seed roles admin/manager/employee? 2nd comparison model: Qwen3 8B?

## Acceptance (Phase 0)
- [x] Tool call ≥8/10 prompts valid (10/10 llama3.1:8b)
- [ ] Container no-net + timeout kill proven (needs Docker — BLOCKED, fallback timeout passes)
- [ ] `internal:true` network blocks outbound (needs Docker — BLOCKED)
- [x] Competitor gaps noted
- [x] Framework chosen (PydanticAI)
