"""Phase 7 acceptance: upload, role-filtered retrieval, citations, audit."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def test_upload_search_cited():
    h = login("admin")
    r = client.post("/documents/upload", files={"file": ("sop.txt", "Reactor pressure limit is 12 bar. Never exceed.")},
                    data={"allowed_roles": "admin,manager,employee"}, headers=h)
    assert r.status_code == 200
    s = client.post("/documents/search", json={"query": "reactor pressure limit"},
                    headers=login("employee")).json()
    assert any("sop.txt" in x["doc"] and "12 bar" in x["text"] for x in s["results"])


def test_employee_blocked_from_restricted_doc():
    h = login("admin")
    client.post("/documents/upload", files={"file": ("secret.txt", "Executive cipher code OMEGA-9.")},
                data={"allowed_roles": "admin"}, headers=h)
    s = client.post("/documents/search", json={"query": "cipher code"},
                    headers=login("employee")).json()
    assert all("secret.txt" not in x["doc"] for x in s["results"])
    # admin CAN see it
    s2 = client.post("/documents/search", json={"query": "cipher code"},
                     headers=login("admin")).json()
    assert any("secret.txt" in x["doc"] for x in s2["results"])


def test_docs_agent_respects_roles():
    r = client.post("/agents/docs/run", json={"tool": "docs_search", "args": {"query": "cipher code"}},
                    headers=login("employee"))
    assert "secret.txt" not in r.text and "OMEGA-9" not in r.text


def test_uploads_and_searches_audited():
    rows = client.get("/audit", headers=login("admin"), params={"action": "doc_search"}).json()
    assert len(rows) >= 1
