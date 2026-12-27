"""General chat history restore — red probe written BEFORE the fix.

Covers:
- normal finish saves exactly 1 assistant row
- Stop mid-stream (generator aclose) saves exactly 1 partial row, no exception
- GET /chats/{id}: own chat returns 200 with messages; nonexistent id returns 404
- no audit row contains message text

Real HTTP client disconnect is not reliably testable via TestClient, so it is
asserted "not testable" here rather than faked.
"""
import json
import asyncio

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.chat.router import ChatIn, post_chat
from backend.app.db.models import SessionLocal, Chat, Message
from backend.app.audit.models import AuditLog

client = TestClient(app)


def login_raw(u: str, p: str):
    r = client.post("/auth/login", json={"username": u, "password": f"{u}123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def assistant_rows(chat_id: int):
    db = SessionLocal()
    try:
        return db.query(Message).filter(
            Message.chat_id == chat_id, Message.role == "assistant"
        ).all()
    finally:
        db.close()


def cleanup_chat(chat_id: int):
    db = SessionLocal()
    try:
        db.query(Message).filter(Message.chat_id == chat_id).delete(
            synchronize_session=False
        )
        db.query(Chat).filter(Chat.id == chat_id).delete(
            synchronize_session=False
        )
        db.commit()
    finally:
        db.close()


def chat_id_from_stream(resp) -> int:
    cid = None
    for line in resp.iter_lines():
        if line.startswith("data: "):
            payload = line[6:].strip()
            if payload == "[DONE]":
                continue
            obj = json.loads(payload)
            if "chat_id" in obj:
                cid = obj["chat_id"]
    return cid


def test_normal_finish_saves_exactly_one_assistant_row():
    headers = login_raw("admin", "admin123")
    with client.stream(
        "POST", "/chat", json={"message": "restore normal finish"}, headers=headers
    ) as resp:
        assert resp.status_code == 200, resp.status_code
        chat_id = chat_id_from_stream(resp)
    assert chat_id is not None
    rows = assistant_rows(chat_id)
    assert len(rows) == 1, f"expected 1 assistant row, got {len(rows)}"
    assert rows[0].content and len(rows[0].content) > 0
    cleanup_chat(chat_id)


def test_stop_midstream_saves_one_partial_row_no_exception():
    headers = login_raw("admin", "admin123")
    chat_id_holder = {}

    async def drive():
        db = SessionLocal()
        try:
            user = {"sub": "admin", "roles": ["admin"]}
            resp = await post_chat(
                ChatIn(message="stop me mid stream please"), user, db
            )
            gen = resp.body_iterator
            first = await gen.__anext__()
            assert first.startswith("data: ")
            obj = json.loads(first[6:].strip())
            chat_id_holder["id"] = obj["chat_id"]
            # consume one real token to be "mid-stream"
            await gen.__anext__()
            await gen.aclose()  # simulate Stop / client disconnect
        finally:
            db.close()

    asyncio.run(drive())
    chat_id = chat_id_holder["id"]
    rows = assistant_rows(chat_id)
    assert len(rows) == 1, f"expected 1 partial assistant row, got {len(rows)}"
    assert rows[0].content and len(rows[0].content) > 0
    cleanup_chat(chat_id)


def test_get_chat_own_200_nonexistent_404():
    headers = login_raw("admin", "admin123")
    with client.stream(
        "POST", "/chat", json={"message": "get me please"}, headers=headers
    ) as resp:
        assert resp.status_code == 200
        chat_id = chat_id_from_stream(resp)
    assert chat_id is not None
    r = client.get(f"/chats/{chat_id}", headers=headers)
    assert r.status_code == 200, r.status_code
    assert len(r.json()["messages"]) >= 1
    r2 = client.get("/chats/999999999", headers=headers)
    assert r2.status_code == 404, r2.status_code
    cleanup_chat(chat_id)


def test_no_audit_row_contains_message_text():
    headers = login_raw("admin", "admin123")
    marker = "RESTOREAUDITMARKER-5f2a"
    with client.stream(
        "POST", "/chat", json={"message": marker}, headers=headers
    ) as resp:
        assert resp.status_code == 200
        for _ in resp.iter_lines():
            pass
    db = SessionLocal()
    try:
        rows = db.query(AuditLog).filter(
            AuditLog.action == "chat_request", AuditLog.user_id == "admin"
        ).all()
        blob = " ".join(
            str(getattr(row, c.name, ""))
            for row in rows
            for c in AuditLog.__table__.columns
        )
        assert marker not in blob, "audit must never contain message content"
    finally:
        db.close()
