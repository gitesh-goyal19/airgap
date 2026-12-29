"""Stage 1: IDOR sweep for runs and remaining user-scoped routes.

- GET /agents/runs/{run_id}: foreign or missing run = 404 (owner check)
- Gateway tokens are owner-scoped (create/revoke already scoped to caller)
- Users: user B cannot delete user A's account (admin-only route)
- Admins cannot read other users' run content
"""
from fastapi.testclient import TestClient
from backend.app.main import app
import uuid, json

client = TestClient(app)
ADMIN_USER, ADMIN_PASS = "admin", "admin123"


def login(username: str, password: str):
    r = client.post("/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def make_user(role: str = "employee"):
    name = f"idor_run_{role}_{uuid.uuid4().hex[:8]}"
    pw = f"{name}-pw"
    r = client.post("/auth/users",
                    json={"username": name, "password": pw, "roles": [role]},
                    headers=login(ADMIN_USER, ADMIN_PASS))
    assert r.status_code in (200, 201), r.text
    h = login(name, pw)
    return name, h


def create_run(headers, agent_id="code", tool="run_python", args=None):
    """POST /agents/{agent_id}/run (SSE) and return the run_id from the first data event."""
    if args is None:
        args = {}
    r = client.post(f"/agents/{agent_id}/run",
                    json={"tool": tool, "args": args}, headers=headers)
    assert r.status_code == 200, r.text
    for line in r.text.split("\n"):
        if line.startswith("data: "):
            try:
                payload = json.loads(line[6:].strip())
                if "run_id" in payload:
                    return payload["run_id"]
            except Exception:
                continue
    raise AssertionError(f"no run_id in SSE response: {r.text!r}")


def test_run_owner_check_foreign_404():
    """User B cannot read User A's run via GET /agents/runs/{run_id}."""
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    run_id = create_run(h_a, agent_id="code", tool="run_python",
                        args={"code": "print('secret')"})
    # B tries to read A's run -> 404 (same as nonexistent)
    r = client.get(f"/agents/runs/{run_id}", headers=h_b)
    assert r.status_code == 404, r.text
    # A can read their own run
    r2 = client.get(f"/agents/runs/{run_id}", headers=h_a)
    assert r2.status_code == 200, r2.text


def test_run_nonexistent_404():
    """GET /agents/runs/{nonexistent} = 404."""
    _, h = make_user("employee")
    r = client.get("/agents/runs/999999", headers=h)
    assert r.status_code == 404, r.text


def test_admin_cannot_read_other_users_runs():
    """Admin cannot read employee's run content (404, not leak)."""
    name, h = make_user("employee")
    admin_h = login(ADMIN_USER, ADMIN_PASS)
    run_id = create_run(h, agent_id="code", tool="run_python",
                        args={"code": "print('secret')"})
    r = client.get(f"/agents/runs/{run_id}", headers=admin_h)
    assert r.status_code == 404, r.text


def test_user_cannot_delete_another_user():
    """User B cannot delete User A's account via DELETE /auth/users/{username}."""
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    # B tries to delete A's account -> 403 (not admin)
    r = client.delete(f"/auth/users/{name_a}", headers=h_b)
    assert r.status_code == 403, r.text


def test_gateway_token_owner_scoped():
    """Gateway tokens: user B cannot revoke user A's tokens."""
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    # A creates a token
    r = client.post("/v1/tokens", headers=h_a)
    assert r.status_code == 200, r.text
    token = r.json()["token"]
    # B tries to revoke (revoke endpoint revokes ALL of caller's tokens,
    # not a specific token, so B revoking only affects B's own tokens)
    r2 = client.post("/v1/tokens/revoke", headers=h_b)
    assert r2.status_code == 200, r2.text
    # A's token should still work (B's revocation only affected B's tokens)
    r3 = client.get("/v1/models", headers={"Authorization": f"Bearer {token}"})
    # The token should still be valid (B can't revoke A's tokens)
    assert r3.status_code == 200, r3.text
