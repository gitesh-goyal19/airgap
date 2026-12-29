# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Employees and IT admins at companies that cannot send data to the cloud (air-gapped / self-hosted environments). Primary job: review, run, and govern AI chat and agent workflows locally, with full auditability and sandboxed code execution.

## Product Purpose

airGap is a self-hosted AI chat and agent platform. It lets employees chat with a local model, run agents and tools in locked-down sandboxes, manage documents/RAG, approve high-risk actions, and audit every action — all without internet access. Success means users can complete governed AI workflows entirely offline, with every action logged and every code run sandboxed.

## Positioning

A security-first, self-hosted AI platform where data never leaves the customer's network and every model call, tool run, and approval is audit-logged. Neighboring SaaS AI tools cannot truthfully offer this combination of local-only operation, sandboxed execution, and append-only audit.

## Operating Context

Offline-first desktop/browser use at 1440x900 and down to 900px-wide windows. Dark-first UI. Keyboard navigation required. Users switch between Chat, Documents, Sandbox, Approvals, Audit, Users, and Code (IDE) pages. No external fonts, images, or CDN resources; all assets self-hosted.

## Capabilities and Constraints

- Pages: Login, Chat, Documents, Sandbox, Approvals, Audit, Users, Code (IDE with Monaco editor)
- Roles: admin, employee
- All API calls through local backend; no CDN, no external fonts, no remote images
- WCAG AA contrast, visible focus states, prefers-reduced-motion respected
- Self-hosted .woff2 fonts only (license recorded in DECISIONS.md)
- Backend: FastAPI + Postgres; Frontend: React + Vite + Tailwind

## Brand Commitments

- Name: airGap
- Voice: calm, serious, trustworthy, precise — a security and control tool, not a flashy AI toy
- Anti-references: no generic purple-gradient AI SaaS, no glassmorphism, no emoji icons, no neon glows
- Dark-first look; tidy light option only if cheap to implement

## Evidence on Hand

- Existing code at /Users/giteshgoyal/Desktop/aIrGap (frontend/src/, backend/app/, deploy/, docs/)
- WORKFLOW.md, AGENTS.md, DECISIONS.md, CODE_WORKSPACE_PROGRESS.md describe current state

## Product Principles

1. Data never leaves the customer's network; no external calls from app code.
2. Every action is audited; audit log is append-only and hash-chained.
3. Code runs only in sandboxed containers; fail closed when Docker is unavailable.
4. UI is dense but readable, keyboard friendly, WCAG AA contrast.
5. Visual changes preserve all existing text labels, button names, aria labels, and element IDs/classes.

## Accessibility & Inclusion

WCAG AA contrast; visible focus states; keyboard navigation; prefers-reduced-motion respected; works at 1440x900 and 900px window widths.
