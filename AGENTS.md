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
