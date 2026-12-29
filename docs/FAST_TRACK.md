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

BATCH R (Run button fixes — two bugs from screenshot)
6. R1 Proposal parser (parseCodeBlocks in IdeView.tsx): when the first line inside
   a fence is only a language word (python, cpp, c, js, ts, bash, json...) or a
   label like "code:" or "filename:", drop it from the saved content. Also strip a
   leading "// path:" or "# path:" line from what gets saved (the path goes to the
   card, not into the file). Unit tests with fixed replies: "```\npython\nprint(1)"
   must save exactly "print(1)\n"; "code:\n```python\n..." likewise; a real first
   line such as "python = 3" must stay.
7. R2 Output panel layout: panel renders as a thin column on the right while the
   editor stops halfway down. Fix the CSS grid so the Output panel sits BELOW the
   editor, full editor width, fixed height 220px, scrollable, with a draggable or
   collapsible handle. Long lines wrap or scroll horizontally; stderr is readable.
   Check with Playwright getBoundingClientRect: panel.top >= editor.bottom,
   panel.width >= 90% of the editor width, the editor keeps the remaining height,
   nothing overflows at 1440x900 and 900x700.
8. R3 Run end to end with real Docker (Docker Desktop must be running; run
   `docker info` first and fail loudly if not): Playwright creates hello.py through
   the proposal card with the "```\npython\n..." reply, clicks Run and expects
   "Hello World" in the panel with exit code 0. Also: a file with a syntax error
   shows the traceback readably; `while True: pass` is killed at the timeout and Run
   works again afterwards; Stop works; a hello.cpp runs. Route mocks registered
   before goto and failing loudly if unused.
9. R4 If Run still fails, print the raw JSON of POST /workspaces/{id}/run for the
   failing file (stdout, stderr, exit_code, startup_error) and fix the root cause.
GATE R: verify_all.sh all PASS, then commit locally (if Batch B is done), report.

BATCH U (UI redesign with Impeccable design skill — visual changes only)
10. U0 From the project root: `npx impeccable install --providers=opencode`. List every
    file it adds, including hooks, and add them to .gitignore later. Do NOT sign in
    to the CLI. Run /impeccable init with this context (do not ask me questions):
    airGap is a self-hosted AI chat and agent platform for companies that cannot
    send data to the cloud. Users are employees and IT admins. Tone: calm, serious,
    trustworthy, precise, like a security and control tool, not a flashy AI toy.
    Dense but readable, keyboard friendly, dark-first, 1440x900 and 900 px wide.
    Pages: Login, Chat, Documents, Sandbox, Approvals, Audit, Users, Code (IDE with
    Monaco). Anti-references: purple gradients, glassmorphism, neon glows, emoji
    icons, generic AI SaaS look. Reference feel: Linear and Vercel dashboards.
    Save PRODUCT.md and DESIGN.md. Take before screenshots of every page at
    1440x900 into frontend/e2e-shots/ui-before/. Run /impeccable critique and audit
    on Chat, Code and Users and give me the top 10 findings plus the proposed design
    direction in 5 lines (tokens, one type pair, spacing scale, radius, density).
    Then continue without waiting unless the direction contradicts my reference feel.
11. U1 Design tokens in styles.css (CSS variables: tinted neutrals, one accent, status
    colors, type scale, spacing, radius, focus ring), self-hosted .woff2 fonts in
    frontend/public/fonts (record the license in THIRD_PARTY_NOTICES.md), WCAG AA
    contrast, visible focus, prefers-reduced-motion. Restyle shell, sidebar, top bar,
    Login.
12. U2 Chat, Documents, Sandbox, Approvals, Audit, Users with the tokens only (no
    one-off colors).
13. U3 Code page: explorer, tabs, Monaco theme matched to the tokens (local theme
    definition only), code chat, proposal cards, diff view, output panel, status bar,
    modals and menus.
14. U4 /impeccable polish and audit on every page, run the Impeccable detector on
    frontend/src and show its output, fix findings, final screenshots into
    docs/screenshots/ui-after/ (fake data only, no personal paths).
Rules for U: no behavior or API changes, no new npm dependencies, no CDN or external
fonts or remote images, the URL gate stays clean, keep every label, aria-label,
id and class that the Playwright scripts select, keep text contents. After each U
step run tsc, vite build, URL gate and the Playwright scripts (uifix_verify,
ide_smoke, agent_feel_fixed_reply, chat_history_probe, and the new Run test).
GATE U: verify_all.sh all PASS, before/after screenshots listed, report, then
continue to Batch C (security) without waiting.

BATCH C (security, the part that matters)
15. Stage 1 from FINISH_PLAN: chat owner column, GET /chats filtered, same 404 for
    foreign or missing chats on every chat route, the IDOR sweep (route table as
    plain lines and a test per object type), gateway token checks.
16. Trimmed Stage 2: AIRGAP_MODE dev/production; production creates admin from
    ADMIN_INITIAL_PASSWORD with must_change_password; refuses to start with a weak
    or missing JWT_SECRET; login throttling (5 failures = 15 min 429); CORS limited
    to the app origin; security headers via middleware (CSP proven with Playwright:
    login, chat, IDE and Monaco work with zero violations). Skip Caddy changes.
17. Stage 4: GET /audit/verify (admin only, recomputes hashes), a "Chain verified"
    badge on the Audit page, optional AUDIT_HMAC_KEY. Tests for both modes.
18. Close the 4 carried findings from Stage 7 with proof (dead kind/workspace_id
    branch, sandbox fails closed, run_code failure shape, strict isolation test).
GATE C: verify_all.sh all PASS, then commit and STOP for my review.

BATCH D (release)
15. scripts/bench.py -> docs/BENCHMARKS.md (TTFT and tokens/s n=10, sandbox cold
    run python and C++ n=20 p50/p95, audit writes/s, test counts).
16. Docs: README (pitch, hero screenshot with fake data, architecture Mermaid,
    security claims each naming its test, honest KNOWN LIMITATIONS, quickstart,
    benchmarks, roadmap with the deferred items: Alembic and Postgres CI, compose
    offline proof, UI redesign), SECURITY.md, ARCHITECTURE.md, DEMO.md,
    THIRD_PARTY_NOTICES.md. Move Work.md, flow.md, AGENTS.md, the progress and PRD
    files into docs/dev-log/. Screenshots only from seeded FAKE data, no personal
    paths.
17. Dev DB reset (back up airgap.db to the archive first), reseed, run
    verify_all.sh and verify_chain (expect 0 problems), final scan, tag v1.0.0 and
    RELEASE_NOTES, print push commands, STOP for "push".