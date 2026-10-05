"""Phase 9 acceptance: token chat, revoked 401, rate limit, audit."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)


def login(u):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def get_token(u="employee"):
    return client.post("/v1/tokens", headers=login(u)).json()["token"]


def test_gateway_chat():
    tok = get_token()
    r = client.post("/v1/chat/completions",
                    json={"model": "llama3.1:8b", "messages": [{"role": "user", "content": "hi"}]},
                    headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200 and "choices" in r.json()


def test_models_list():
    r = client.get("/v1/models", headers={"Authorization": f"Bearer {get_token()}"})
    assert any(m["id"] == "llama3.1:8b" for m in r.json()["data"])


def test_revoked_401():
    tok = get_token()
    client.post("/v1/tokens/revoke", headers=login("employee"))
    r = client.post("/v1/chat/completions",
                    json={"model": "llama3.1:8b", "messages": [{"role": "user", "content": "hi"}]},
                    headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401


def test_rate_limit_and_audit():
    import pytest
    from backend.app.gateway.router import _rate
    from fastapi import HTTPException
    key = "test-key-123"
    for _ in range(5):
        _rate(key, limit=5)
    with pytest.raises(HTTPException) as e:
        _rate(key, limit=5)
    assert e.value.status_code == 429
    # gateway requests are audited
    rows = client.get("/audit", headers=login("admin"), params={"action": "gateway_request"}).json()
    assert len(rows) >= 1
