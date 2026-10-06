"""Phase 5 acceptance: grants, validation, step audit."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def requester():
    """Second admin: files agent is admin-only, and the requester can never
    approve their own request, so approval tests need two admins."""
    client.post("/auth/users",
                json={"username": "helper_admin", "password": "helper_admin123",
                      "roles": ["admin"]},
                headers=login("admin"))
    return login("helper_admin")


def test_employee_cannot_use_files_agent():
    r = client.post("/agents/files/run", json={"tool": "write_file", "args": {"path": "x", "content": "y"}},
                    headers=login("employee"))
    assert r.status_code == 403


def test_agent_cannot_call_ungranted_tool():
    r = client.post("/agents/code/run", json={"tool": "delete_file", "args": {"path": "x"}},
                    headers=login("employee"))
    assert r.status_code == 403


def test_bad_args_rejected():
    r = client.post("/agents/code/run", json={"tool": "run_python", "args": {"nope": 1}},
                    headers=login("employee"))
    assert "bad args" in r.text


def test_code_run_streams_and_audits():
    h = login("employee")
    r = client.post("/agents/code/run", json={"tool": "run_python", "args": {"code": "print(2+2)"}}, headers=h)
    assert "tool_result" in r.text
    rows = client.get("/audit", headers=login("admin"), params={"action": "tool_call"}).json()
    assert any("run_python" in str(x) for x in rows)


def test_run_steps_visible():
    h = requester()
    r = client.post("/agents/files/run",
                    json={"tool": "write_file", "args": {"path": "note.txt", "content": "hello"}},
                    headers=h)
    import json
    line = next(l for l in r.text.splitlines() if "awaiting_approval" in l).strip()
    aid = json.loads(line[len("data:"):].strip())["approval_id"]
    client.post(f"/approvals/{aid}/approve", headers=login("admin"))
    start = next(l for l in r.text.splitlines() if "run_id" in l).strip()
    rid = json.loads(start[len("data:"):].strip())["run_id"]
    d = client.get(f"/agents/runs/{rid}", headers=h).json()
    assert d["status"] == "completed" and d["steps"][0]["tool"] == "write_file"


def test_path_escape_blocked():
    import json
    r = client.post("/agents/files/run",
                    json={"tool": "write_file", "args": {"path": "../../evil", "content": "x"}},
                    headers=requester())
    # high-risk pauses first; the escape is rejected at approval-execution time
    line = next(l for l in r.text.splitlines() if "awaiting_approval" in l).strip()
    aid = json.loads(line[len("data:"):].strip())["approval_id"]
    res = client.post(f"/approvals/{aid}/approve", headers=login("admin")).json()
    assert "escapes workspace" in json.dumps(res)
