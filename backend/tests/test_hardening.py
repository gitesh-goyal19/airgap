"""Carried Phase-2 findings — hardening regression tests (tests FIRST).

F1  POST /chat still accepted the dead `kind`/`workspace_id` fields and had a
    broken code-kind branch. General chat must ignore those fields and always
    create `kind="general"` chats with no workspace binding (the DB held 342/342
    general chats, 0 code chats — the branch was provably dead).
F2  `run_code` silently executed untrusted code on the HOST when Docker was
    unavailable. It must FAIL CLOSED: no execution, backend="unavailable",
    non-zero exit code, clear message.
F3  `run_code_docker` could not distinguish "container failed to start" from
    "code exited non-zero". It must report `startup_error=True` only for
    startup failures and `False` for normal runs/timeouts.

These tests live in a new file; the 13 pre-existing test files are untouched
(except test_spike.py's intentionally loose egress assertion, which this work
strengthens — approved by the user's "Fix carried findings" choice).
"""
import os

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.config import settings
from backend.app.db.models import SessionLocal, Chat, Message
from backend.app.sandbox import run_code as rc

client = TestClient(app)


@pytest.fixture(autouse=True)
def offline_llm(monkeypatch):
    monkeypatch.setattr(settings, "LLM_BASE_URL", "http://127.0.0.1:9")
    monkeypatch.setattr(settings, "LLM_MODEL", "test-model")


def _chat_id_from_stream(text: str) -> int:
    for line in text.splitlines():
        if line.startswith("data: ") and '"chat_id"' in line:
            return int(line[6:].split(":")[1].split("}")[0])
    raise AssertionError(f"no chat_id event in {text[:200]!r}")


def _delete_chat(chat_id: int) -> None:
    db = SessionLocal()
    try:
        db.query(Message).filter(Message.chat_id == chat_id).delete()
        db.query(Chat).filter(Chat.id == chat_id).delete()
        db.commit()
    finally:
        db.close()


# ---------- F1: dead code-kind logic removed from general chat ----------

def test_post_chat_ignores_dead_kind_fields(admin_headers):
    r = client.post(
        "/chat",
        json={"message": "hardening probe", "kind": "code", "workspace_id": "someone-else"},
        headers=admin_headers,
    )
    assert r.status_code == 200, r.text
    cid = _chat_id_from_stream(r.text)
    try:
        db = SessionLocal()
        try:
            chat = db.get(Chat, cid)
            assert chat is not None
            assert chat.kind == "general", f"dead kind field leaked through: {chat.kind!r}"
            assert chat.workspace_id is None, f"workspace bound: {chat.workspace_id!r}"
        finally:
            db.close()
    finally:
        _delete_chat(cid)


def test_post_chat_cannot_create_code_kind(admin_headers):
    db = SessionLocal()
    try:
        before = db.query(Chat).filter(Chat.kind != "general").count()
    finally:
        db.close()
    r = client.post("/chat", json={"message": "kind probe", "kind": "code"},
                    headers=admin_headers)
    assert r.status_code == 200
    cid = _chat_id_from_stream(r.text)
    try:
        db = SessionLocal()
        try:
            after = db.query(Chat).filter(Chat.kind != "general").count()
            assert after == before, "POST /chat created a non-general chat"
        finally:
            db.close()
    finally:
        _delete_chat(cid)


# ---------- F2: run_code fails closed without Docker ----------

def test_run_code_fails_closed_without_docker(monkeypatch, tmp_path):
    marker = tmp_path / "host-executed.txt"
    monkeypatch.setattr(rc, "docker_available", lambda: False)
    code = f"open({str(marker)!r}, 'w').write('pwned')"
    res = rc.run_code(code)
    assert res["backend"] == "unavailable", f"expected fail-closed backend, got {res}"
    assert res["exit_code"] != 0
    assert "unavailable" in res["stderr"].lower()
    assert res["startup_error"] is False
    assert not marker.exists(), "code MUST NOT execute on the host when Docker is unavailable"


def test_run_code_unavailable_shape_is_consistent(monkeypatch):
    monkeypatch.setattr(rc, "docker_available", lambda: False)
    res = rc.run_code("print('never runs')")
    for key in ("exit_code", "stdout", "stderr", "duration_ms", "timed_out",
                "backend", "startup_error"):
        assert key in res, f"missing key {key!r} in {res}"
    assert res["stdout"] == ""
    assert res["timed_out"] is False


# ---------- F3: startup vs runtime failure shape ----------

def test_run_code_docker_startup_failure_is_flagged(monkeypatch):
    import docker

    def boom(*_a, **_k):
        raise RuntimeError("daemon gone")

    monkeypatch.setattr(docker, "from_env", boom)
    res = rc.run_code_docker("print(1)")
    assert res["startup_error"] is True
    assert res["backend"] == "docker"
    assert res["exit_code"] == 1
    assert "daemon gone" in res["stderr"]


def test_run_code_docker_runtime_exit_is_not_startup_error():
    if not rc.docker_available():
        pytest.skip("Docker daemon unavailable — runtime shape needs a real container")
    res = rc.run_code_docker("raise SystemExit(3)")
    assert res["startup_error"] is False, f"runtime exit misflagged as startup failure: {res}"
    assert res["backend"] == "docker"
    assert res["exit_code"] == 3


def test_run_code_docker_normal_run_is_not_startup_error():
    if not rc.docker_available():
        pytest.skip("Docker daemon unavailable — normal shape needs a real container")
    res = rc.run_code_docker("print('ok')")
    assert res["startup_error"] is False
    assert res["exit_code"] == 0
    assert res["stdout"].strip() == "ok"
