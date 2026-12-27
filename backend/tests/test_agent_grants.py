"""Per-user agent grants: admin assigns which agents an employee may use.

Semantics: no grant rows -> role defaults (docs+code for employee, all for
admin). Any rows -> explicit list replaces defaults. All grant management
is admin-only.
"""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)

U = "grant_emp"


def login(u, pw=None):
    r = client.post("/auth/login", json={"username": u, "password": pw or f"{u}123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def ensure_user(u):
    client.post("/auth/users",
                json={"username": u, "password": f"{u}123", "roles": ["employee"]},
                headers=login("admin"))


def catalog(headers):
    r = client.get("/agents/catalog", headers=headers)
    assert r.status_code == 200, r.text
    return {a["id"]: a["allowed"] for a in r.json()}


def test_defaults_follow_roles():
    ensure_user(U)
    emp = login(U)
    assert catalog(emp) == {"docs": True, "code": True, "files": False}
    adm = catalog(login("admin"))
    assert adm == {"docs": True, "code": True, "files": True}


def test_admin_can_restrict_employee_to_docs_only():
    ensure_user(U)
    admin = login("admin")
    r = client.put(f"/agents/grants/{U}", json={"agents": ["docs"]}, headers=admin)
    assert r.status_code == 200, r.text
    emp = login(U)
    assert catalog(emp) == {"docs": True, "code": False, "files": False}
    # enforcement: code tool now forbidden, docs still fine
    assert client.post("/agents/code/run", json={"tool": "run_python", "args": {"code": "print(1)"}},
                       headers=emp).status_code == 403
    # reset to role defaults
    assert client.put(f"/agents/grants/{U}", json={"agents": []}, headers=admin).status_code == 200
    assert catalog(emp) == {"docs": True, "code": True, "files": False}


def test_grant_endpoints_are_admin_only():
    ensure_user(U)
    emp = login(U)
    assert client.get("/agents/grants", headers=emp).status_code == 403
    assert client.put(f"/agents/grants/{U}", json={"agents": ["docs"]}, headers=emp).status_code == 403


def test_grants_reject_unknown_agent_and_user():
    admin = login("admin")
    assert client.put(f"/agents/grants/{U}", json={"agents": ["nope"]}, headers=admin).status_code == 400
    assert client.put("/agents/grants/ghost_user_xyz", json={"agents": ["docs"]},
                      headers=admin).status_code == 404
