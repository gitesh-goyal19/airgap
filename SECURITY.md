# Security Model

airGap is designed for air-gapped environments where no data leaves the building. Every component operates under the assumption that the network cannot be trusted, and every action is audited.

## Security Model

### 1. No External Network Calls

All backend HTTP calls (LLM, embeddings) go through a single outbound HTTP wrapper. In `AIRGAP_MODE=local_only` or `production`, the app refuses to start if `LLM_BASE_URL` or `EMBED_MODEL` endpoint host is not loopback, RFC1918, `*.internal`, a compose service name, or in `ALLOWED_HOSTS`.

Static tests verify no `requests`/`httpx`/`urllib`/`aiohttp`/`socket` usage outside the wrapper module.

### 2. Sandbox Isolation

Code execution happens in Docker containers with:
- `network_mode="none"` — no network access
- Read-only root filesystem with `/scratch` tmpfs
- Non-root user (`user="1000"`)
- All capabilities dropped (`cap_drop=["ALL"]`)
- `no-new-privileges`
- Memory and CPU limits
- Container deleted after each run

### 3. Fail-Closed Sandbox

`run_code()` fails closed when Docker is unavailable — it returns `backend="unavailable"` and never executes code on the host. `run_code_fallback()` exists only as an explicit test utility and is unreachable from `run_code()`.

### 4. Audit Log

All security-relevant actions are written to an append-only audit log with hash-chained integrity:
- `GET /audit/verify` recomputes every hash and reports problems
- Optional `AUDIT_HMAC_KEY` enables HMAC-SHA256 row hashes
- Admin-only access to audit log and export
- Database role `REVOKE UPDATE, DELETE` on `audit_logs` (Postgres)

### 5. Authentication & Authorization

- Short-lived access JWT (15 min) + HttpOnly refresh token (8h absolute cap)
- Atomic refresh token rotation with family revocation on reuse
- Login throttling: 5 consecutive failures = 15 minutes of 429
- Role-based access control (admin/employee)
- `must_change_password` flag for forced password changes

### 6. CORS & Headers

- CORS limited to app origin (no `*`)
- Security headers: CSP, nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy

## Threat Model

| Threat | Mitigation |
|--------|------------|
| Data exfiltration | No outbound network calls from app code; sandbox has no network |
| Cross-user data access | Owner-scoped chats, workspaces, approvals, documents |
| Sandbox escape | Docker container isolation, no network, read-only FS, dropped capabilities |
| Audit log tampering | Hash chain verification, append-only database role |
| Credential theft | Short-lived access tokens, HttpOnly refresh cookies, family revocation |

## Reporting Security Issues

Please report security issues to the project maintainer. Do not disclose publicly until addressed.
