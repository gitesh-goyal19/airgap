-- Phase 8: app DB user gets INSERT+SELECT on audit_logs only (no UPDATE/DELETE).
-- Applied by Postgres entrypoint on first init. SQLite dev note: unenforceable
-- locally; enforced here in production compose.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'airgap_app') THEN
    CREATE ROLE airgap_app LOGIN PASSWORD 'airgap_app_pw_change_me';
  END IF;
END $$;
GRANT CONNECT ON DATABASE airgap TO airgap_app;
GRANT USAGE ON SCHEMA public TO airgap_app;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA public TO airgap_app;
REVOKE UPDATE, DELETE ON audit_logs FROM airgap_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE UPDATE, DELETE ON TABLES FROM airgap_app;

-- Phase 10: Code workspace (new tables only; existing tables untouched).
-- Mirrors backend/app/workspaces/models.py. id is uuid4 hex and is the ONLY
-- thing used in file paths (the user-supplied name is display-only).
CREATE TABLE IF NOT EXISTS workspaces (
    id VARCHAR(32) PRIMARY KEY,
    owner VARCHAR(100) NOT NULL,
    name VARCHAR(60) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_workspaces_owner ON workspaces (owner);

CREATE TABLE IF NOT EXISTS feature_grants (
    username VARCHAR(100) NOT NULL,
    feature VARCHAR(50) NOT NULL,
    PRIMARY KEY (username, feature)
);

-- Phase 4 Stage 4: refresh token store (hashes only, never plaintext)
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL,
    family_id VARCHAR(64) NOT NULL,
    token_hash VARCHAR(64) UNIQUE NOT NULL,
    family_started_at TIMESTAMP NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMP NOT NULL,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    replaced_by VARCHAR(64),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_refresh_tokens_username ON refresh_tokens (username);
CREATE INDEX IF NOT EXISTS ix_refresh_tokens_family ON refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS ix_refresh_tokens_hash ON refresh_tokens (token_hash);
