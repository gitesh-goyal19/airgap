FAST TRACK to v1.0 — overrides FINISH_PLAN.md stage gates and backup rules.

New rules: work in batches; do NOT stop between stages; stop only at BATCH gates
or when a decision is needed. No per-file backups after the first commit (git is
the backup). Run only relevant tests after each change; run scripts/verify_all.sh
at each batch gate. Reports: max 15 plain lines (no tables): changed files with
a reason, test totals, "not run" items, [YOU] tasks. Evidence only; never call
a failure "pre-existing/flaky" without proof.

BATCH A (fix masked problems first)
1. Docker tests: with Docker running, the skipped tests must RUN and pass. Skip
   only if `docker info` fails. Report skipped count and reasons.
2. Session restore: on page reload the app must stay logged in via /auth/refresh
   (cookie), with no re-login. Fix the app, then remove the re-login hacks from
   the Playwright scripts. Get chat_history_probe.mjs and uifix_verify.mjs green.
   Restore the weakened agent_feel_fixed_reply checks (proposal-key reuse) by fixing
   the code or the script properly.
3. Create scripts/verify_all.sh (backend suite, tsc, vite build, URL gate, the
   Playwright scripts that need no live model; plain PASS/FAIL lines).
GATE A: report, then continue straight to B.

BATCH B (get it safe on GitHub, private)
4. .gitignore, remove strays (frontend/frontend, run_code.py.bak, .vite),
   move .backups/ to ~/airgap-backups-archive, LICENSE (MIT), .env.example
   (placeholders), scripts/prepush_scan.sh (working tree + git log --all for
   secrets, tokens, emails, /Users/<name>).
5. Show me the commit plan as plain lines, then STOP: wait for "go commits" and the
   private repo URL. After "go commits": commit in logical groups, run the scan,
   print the push commands, STOP and wait for "push" (never force).
GATE B.

BATCH C (security, the part that matters)
6. Stage 1 from FINISH_PLAN: chat owner column, GET /chats filtered, same 404 for
   foreign or missing chats on every chat route, the IDOR sweep (route table as
   plain lines and a test per object type), gateway token checks.
7. Trimmed Stage 2: AIRGAP_MODE dev/production; production creates admin from
   ADMIN_INITIAL_PASSWORD with must_change_password; refuses to start with a weak
   or missing JWT_SECRET; login throttling (5 failures = 15 min 429); CORS limited
   to the app origin; security headers via middleware (CSP proven with Playwright:
   login, chat, IDE and Monaco work with zero violations). Skip Caddy changes.
8. Stage 4: GET /audit/verify (admin only, recomputes hashes), a "Chain verified"
   badge on the Audit page, optional AUDIT_HMAC_KEY. Tests for both modes.
9. Close the 4 carried findings from Stage 7 with proof (dead kind/workspace_id
   branch, sandbox fails closed, run_code failure shape, strict isolation test).
GATE C: verify_all.sh all PASS, then commit and STOP for my review.

BATCH D (release)
10. scripts/bench.py -> docs/BENCHMARKS.md (TTFT and tokens/s n=10, sandbox cold
    run python and C++ n=20 p50/p95, audit writes/s, test counts).
11. Docs: README (pitch, hero screenshot with fake data, architecture Mermaid,
    security claims each naming its test, honest KNOWN LIMITATIONS, quickstart,
    benchmarks, roadmap with the deferred items: Alembic and Postgres CI, compose
    offline proof, UI redesign), SECURITY.md, ARCHITECTURE.md, DEMO.md,
    THIRD_PARTY_NOTICES.md. Move Work.md, flow.md, AGENTS.md, the progress and PRD
    files into docs/dev-log/. Screenshots only from seeded FAKE data, no personal
    paths.
12. Dev DB reset (back up airgap.db to the archive first), reseed, run
    verify_all.sh and verify_chain (expect 0 problems), final scan, tag v1.0.0 and
    RELEASE_NOTES, print push commands, STOP for "push".