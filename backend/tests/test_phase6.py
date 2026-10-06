"""Phase 6 acceptance: high-risk pauses, approve/reject, no self-approve."""
import json
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def requester():
    """A second admin: only admins may use the files agent, and the
    requester can never approve their own request, so tests need two admins."""
    client.post("/auth/users",
                json={"username": "helper_admin", "password": "helper_admin123",
                      "roles": ["admin"]},
                headers=login("admin"))
    return login("helper_admin")


def start_write(headers, path="gated.txt", content="gated"):
    r = client.post("/agents/files/run",
                    json={"tool": "write_file", "args": {"path": path, "content": content}},
                    headers=headers)
    assert "awaiting_approval" in r.text, r.text
    line = next(l for l in r.text.splitlines() if "awaiting_approval" in l).strip()
    return json.loads(line[len("data:"):].strip())["approval_id"]


def test_high_risk_does_not_execute():
    import os
    p = "workspace/should_not_exist.txt"
    if os.path.exists(p):
        os.remove(p)
    start_write(requester(), path="should_not_exist.txt")
    assert not os.path.exists(p)


def test_approve_executes():
    aid = start_write(requester(), path="approved.txt", content="yes")
    # helper requested it; admin approves
    r = client.post(f"/approvals/{aid}/approve", headers=login("admin"))
    assert r.json()["status"] == "approved"
    assert open("workspace/approved.txt").read() == "yes"


def test_reject_stops_run():
    aid = start_write(requester(), path="rejected.txt", content="no")
    r = client.post(f"/approvals/{aid}/reject", headers=login("admin"))
    assert r.json()["status"] == "rejected"
    import os
    assert not os.path.exists("workspace/rejected.txt")


def test_employee_cannot_approve():
    aid = start_write(requester(), path="emp.txt", content="x")
    assert client.post(f"/approvals/{aid}/approve", headers=login("employee")).status_code == 403


def test_requester_cannot_self_approve():
    aid = start_write(login("admin"), path="self.txt", content="x")
    assert client.post(f"/approvals/{aid}/approve", headers=login("admin")).status_code == 403


def test_low_risk_needs_no_approval():
    r = client.post("/agents/code/run", json={"tool": "run_python", "args": {"code": "print(1)"}},
                    headers=login("employee"))
    assert "awaiting_approval" not in r.text and "tool_result" in r.text
