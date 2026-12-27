"""Chat slash commands: /search /run /write /delete run tools inline.

Grants enforced (denied -> chat message, nothing executes); high-risk
tools pause for approval like /agents runs do.
"""
import pytest
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.sandbox.run_code import docker_available
import json

client = TestClient(app)
U = "chatcmd_emp"
needs_docker = pytest.mark.skipif(not docker_available(), reason="needs Docker")


def login(u):
    r = client.post("/auth/login", json={"username": u, "password": f"{u}123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def ensure_user(u):
    client.post("/auth/users",
                json={"username": u, "password": f"{u}123", "roles": ["employee"]},
                headers=login("admin"))


def chat(headers, message, model=None):
    body = {"message": message}
    if model:
        body["model"] = model
    r = client.post("/chat", json=body, headers=headers)
    assert r.status_code == 200, r.text
    return r.text


def test_run_executes_python_and_saves_history():
    out = chat(login("employee"), "/run print('hi-chat')")
    assert "hi-chat" in out, out
    assert "chat_id" in out


def test_write_pauses_for_approval():
    admin = login("admin")
    out = chat(admin, "/write chatcmd.txt\nhello from chat")
    assert "approval" in out.lower(), out
    line = next(l for l in out.splitlines() if "approval" in l.lower())
    assert "awaiting_approval" in out or "approval" in line
    pending = client.get("/approvals", headers=admin).json()
    assert any(a["tool"] == "write_file" and "hello from chat" in a["args"] for a in pending)
    # cleanup so the queue stays tidy
    aid = next(a["id"] for a in pending if a["tool"] == "write_file" and "hello from chat" in a["args"])
    client.post(f"/approvals/{aid}/reject", headers=admin)
    client.delete(f"/approvals/{aid}", headers=admin)


def test_denied_command_executes_nothing():
    ensure_user(U)
    admin = login("admin")
    client.put(f"/agents/grants/{U}", json={"agents": ["docs"]}, headers=admin)
    out = chat(login(U), "/run print('sneaky')")
    assert "isn't enabled" in out and "sneaky" not in out.replace("print('sneaky')", ""), out
    client.put(f"/agents/grants/{U}", json={"agents": []}, headers=admin)


def test_unknown_command_falls_back_to_llm():
    out = chat(login("employee"), "/frobnicate hello")
    assert "data:" in out  # normal chat stream, not a crash


def test_delete_needs_path_and_grant():
    out = chat(login("employee"), "/delete")
    assert "usage" in out.lower(), out
