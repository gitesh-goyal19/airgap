"""Phase 2 acceptance (tests first): 401/403/expired/hash/protected chat."""
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.auth.security import make_token, hash_pw, verify_pw

client = TestClient(app)


def auth(username="employee"):
    # token for seeded user; seed first via scripts/seed.py
    r = client.post("/auth/login", json={"username": username, "password": f"{username}123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_no_token_401():
    assert client.post("/chat", json={"message": "hi"}).status_code == 401


def test_employee_admin_403():
    assert client.get("/auth/admin-ping", headers=auth("employee")).status_code == 403


def test_admin_ok():
    assert client.get("/auth/admin-ping", headers=auth("admin")).status_code == 200


def test_expired_rejected():
    tok = make_token("employee", ["employee"], ttl_min=-1)
    r = client.post("/chat", json={"message": "hi"},
                    headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401


def test_passwords_hashed():
    h = hash_pw("secret")
    assert h != "secret" and verify_pw("secret", h)


def test_chat_needs_auth_but_works_with_token():
    r = client.post("/chat", json={"message": "hello phase2"}, headers=auth("employee"))
    assert r.status_code == 200 and "data:" in r.text
