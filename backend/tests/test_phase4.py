"""Phase 4 acceptance. Docker-only isolation tests skip without Docker."""
import pytest
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.sandbox.run_code import run_code, docker_available

client = TestClient(app)
needs_docker = pytest.mark.skipif(not docker_available(), reason="needs Docker")


def login(u="employee"):
    return {"Authorization": f"Bearer {client.post('/auth/login', json={'username': u, 'password': f'{u}123'}).json()['access_token']}"}


def test_echo_works():
    assert run_code("print('hi')")["stdout"].strip() == "hi"


def test_infinite_loop_killed():
    r = run_code("while True: pass", timeout_s=3)
    assert r["timed_out"] and r["exit_code"] == 124


def test_requires_auth():
    assert client.post("/sandbox/run", json={"code": "print(1)"}).status_code == 401


def test_run_audited():
    h = login()
    client.post("/sandbox/run", json={"code": "print(1)"}, headers=h)
    rows = client.get("/audit", headers=login("admin"), params={"action": "sandbox_run"}).json()
    assert len(rows) >= 1


@needs_docker
def test_http_blocked_in_docker():
    r = run_code("import urllib.request; print(urllib.request.urlopen('https://example.com', timeout=5).status)")
    assert r["exit_code"] != 0  # no network in container


@needs_docker
def test_filesystem_readonly_in_docker():
    # read-only root FS: writing outside /scratch must fail
    r = run_code("open('/etc/evil.txt','w').write('x')")
    assert r["exit_code"] != 0
    # ...while the scratch dir is writable
    r2 = run_code("open('/scratch/ok.txt','w').write('x'); print('scratch-ok')")
    assert r2["stdout"].strip() == "scratch-ok"
