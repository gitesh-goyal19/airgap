"""Phase 1 acceptance: health, SSE chat streams tokens, history reloadable."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_chat_streams_and_saves():
    tok = client.post("/auth/login", json={"username": "employee", "password": "employee123"}).json()["access_token"]
    h = {"Authorization": f"Bearer {tok}"}
    r = client.post("/chat", json={"message": "hello phase1"}, headers=h)
    assert r.status_code == 200
    assert "data:" in r.text  # SSE tokens arrived
    # history endpoint returns saved messages
    h = client.get("/chats/1", headers=h)
    assert h.status_code == 200
    roles = [m["role"] for m in h.json()["messages"]]
    assert "user" in roles and "assistant" in roles
