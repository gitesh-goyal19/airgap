"""Approvals history management: list decided rows, delete one, clear decided.

Rules: admin only (employee gets 403 everywhere), pending rows can never
be deleted (must be approved/rejected first), every delete is audited.
"""
import json
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    r = client.post("/auth/login", json={"username": u, "password": f"{u}12345"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def admin_login():
    r = client.post("/auth/login", json={"username": "admin", "password": "admin123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def ensure_admin(u="helper_admin"):
    # idempotent: user may already exist from an earlier run
    client.post("/auth/users",
                json={"username": u, "password": f"{u}12345",
                      "roles": ["admin"]},
                headers=admin_login())
    return login(u)


def start_write(headers, path, content="x"):
    r = client.post("/agents/files/run",
                    json={"tool": "write_file",
                          "args": {"path": path, "content": content}},
                    headers=headers)
    assert "awaiting_approval" in r.text, r.text
    line = next(l for l in r.text.splitlines() if "awaiting_approval" in l).strip()
    return json.loads(line[len("data:"):].strip())["approval_id"]


def decide(aid, verdict):
    r = client.post(f"/approvals/{aid}/{verdict}", headers=admin_login())
    assert r.status_code == 200, r.text


def test_history_lists_decided_rows():
    req = ensure_admin("hist_req")
    aid = start_write(req, path="hist1.txt")
    decide(aid, "reject")
    rows = client.get("/approvals?status=all", headers=admin_login()).json()
    match = [r for r in rows if r["id"] == aid]
    assert match and match[0]["status"] == "rejected", rows
    # default (no param) stays pending-only for backward compat
    pending = client.get("/approvals", headers=admin_login()).json()
    assert all(r["status"] == "pending" for r in pending)


def test_employee_cannot_read_history_or_delete():
    r = client.post("/auth/login", json={"username": "employee", "password": "employee123"})
    assert r.status_code == 200, r.text
    emp = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/approvals?status=all", headers=emp).status_code == 403
    assert client.delete("/approvals/1", headers=emp).status_code == 403
    assert client.post("/approvals/clear-history", headers=emp).status_code == 403


def test_admin_can_delete_single_decided_row():
    req = ensure_admin("del_req")
    aid = start_write(req, path="del1.txt")
    decide(aid, "reject")
    # pending rows are protected: create another, try deleting while pending
    aid2 = start_write(req, path="del2.txt")
    assert client.delete(f"/approvals/{aid2}", headers=admin_login()).status_code in (400, 404)
    decide(aid2, "reject")
    assert client.delete(f"/approvals/{aid2}", headers=admin_login()).status_code == 200
    rows = client.get("/approvals?status=all", headers=admin_login()).json()
    assert all(r["id"] != aid2 for r in rows)
    # unknown id
    assert client.delete("/approvals/999999", headers=admin_login()).status_code == 404


def test_admin_can_clear_decided_history_keeps_pending():
    req = ensure_admin("clr_req")
    pending_id = start_write(req, path="clr_keep.txt")
    done_id = start_write(req, path="clr_gone.txt")
    decide(done_id, "reject")
    r = client.post("/approvals/clear-history", headers=admin_login())
    assert r.status_code == 200 and r.json()["cleared"] >= 1
    rows = client.get("/approvals?status=all", headers=admin_login()).json()
    assert all(r["status"] == "pending" for r in rows)
    assert any(r["id"] == pending_id for r in rows)
    # cleanup: decide the leftover so later runs start clean
    decide(pending_id, "reject")
    client.post("/approvals/clear-history", headers=admin_login())
