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
