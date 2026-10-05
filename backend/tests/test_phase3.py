"""Phase 3 acceptance: audit entries, admin-only viewer, hash chain, CSV."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def test_login_and_chat_audited():
    admin = login("admin")
    client.post("/chat", json={"message": "audit me"}, headers=login("employee"))
    rows = client.get("/audit", headers=admin).json()
    actions = [r["action"] for r in rows]
    assert "login_success" in actions and "chat_request" in actions


def test_failed_login_audited():
    client.post("/auth/login", json={"username": "employee", "password": "wrong"})
    rows = client.get("/audit", headers=login("admin"), params={"action": "login_failed"}).json()
    assert len(rows) >= 1


def test_employee_cannot_read_audit():
    assert client.get("/audit", headers=login("employee")).status_code == 403


def test_hash_chain_intact():
    rows = client.get("/audit", headers=login("admin"), params={"limit": 1000}).json()
    assert len(rows) >= 2
    asc = sorted(rows, key=lambda r: r["id"])
    for prev, cur in zip(asc, asc[1:]):
        assert cur["prev_hash"] == prev["row_hash"]


def test_csv_export_admin_only():
    assert "login_success" in client.get("/audit/export", headers=login("admin")).text
    assert client.get("/audit/export", headers=login("employee")).status_code == 403
