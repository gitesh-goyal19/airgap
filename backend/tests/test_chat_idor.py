"""Stage 1: IDOR sweep for chats — owner enforcement on every chat route.

- POST /chat sets owner = caller username
- GET /chats lists only the caller's chats
- GET /chats/{id}: foreign or missing chat = 404 (same response either way)
- POST /chat with existing foreign chat_id = 404
- Legacy chats (owner NULL/'') are invisible to everyone
- Admins have no access to other users' chat content
"""
from fastapi.testclient import TestClient
from backend.app.main import app
import uuid, json

client = TestClient(app)
ADMIN_USER, ADMIN_PASS = "admin", "admin123"


def login(username: str, password: str):
    r = client.post("/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def make_user(role: str = "employee"):
    name = f"idor_{role}_{uuid.uuid4().hex[:8]}"
    pw = f"{name}-pw"
    r = client.post("/auth/users",
                    json={"username": name, "password": pw, "roles": [role]},
                    headers=login(ADMIN_USER, ADMIN_PASS))
    assert r.status_code in (200, 201), r.text
    h = login(name, pw)
    return name, h


def create_chat(headers, message="hello"):
    """POST /chat (SSE) and return the chat_id from the first data event."""
    r = client.post("/chat", json={"message": message}, headers=headers)
    assert r.status_code == 200, r.text
    for line in r.text.split("\n"):
        if line.startswith("data: "):
            try:
                payload = json.loads(line[6:].strip())
                if "chat_id" in payload:
                    return payload["chat_id"]
            except Exception:
                continue
    raise AssertionError(f"no chat_id in SSE response: {r.text!r}")


def test_chat_owner_set_on_create():
    name, h = make_user("employee")
    chat_id = create_chat(h, "hello from idor test")
    g = client.get(f"/chats/{chat_id}", headers=h)
    assert g.status_code == 200, g.text


def test_get_chats_lists_only_callers_chats():
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    c1 = create_chat(h_a, "A chat one")
    c2 = create_chat(h_a, "A chat two")
    c3 = create_chat(h_b, "B chat")
    list_a = client.get("/chats", headers=h_a).json()
    ids_a = {c["id"] for c in list_a}
    assert c1 in ids_a and c2 in ids_a
    assert c3 not in ids_a
    list_b = client.get("/chats", headers=h_b).json()
    ids_b = {c["id"] for c in list_b}
    assert c3 in ids_b
    assert c1 not in ids_b and c2 not in ids_b


def test_get_chat_foreign_404():
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    c = create_chat(h_a, "secret")
    r = client.get(f"/chats/{c}", headers=h_b)
    assert r.status_code == 404, r.text
    r2 = client.get("/chats/999999", headers=h_b)
    assert r2.status_code == 404, r2.text


def test_post_chat_existing_foreign_chat_id_404():
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    c = create_chat(h_a, "secret")
    r = client.post("/chat", json={"message": "hijack", "chat_id": c},
                    headers=h_b)
    assert r.status_code == 404, r.text


def test_admin_no_access_to_other_users_chats():
    name, h = make_user("employee")
    admin_h = login(ADMIN_USER, ADMIN_PASS)
    c = create_chat(h, "secret")
    r = client.get(f"/chats/{c}", headers=admin_h)
    assert r.status_code == 404, r.text
    list_admin = client.get("/chats", headers=admin_h).json()
    ids_admin = {c2["id"] for c2 in list_admin}
    assert c not in ids_admin


def test_legacy_chats_without_owner_invisible():
    from backend.app.db.models import SessionLocal, Chat
    db = SessionLocal()
    try:
        legacy = Chat(title="legacy orphan", owner="", kind="general")
        db.add(legacy)
        db.commit()
        legacy_id = legacy.id
    finally:
        db.close()
    name, h = make_user("employee")
    admin_h = login(ADMIN_USER, ADMIN_PASS)
    r = client.get(f"/chats/{legacy_id}", headers=h)
    assert r.status_code == 404, r.text
    r2 = client.get(f"/chats/{legacy_id}", headers=admin_h)
    assert r2.status_code == 404, r2.text
    list_a = client.get("/chats", headers=h).json()
    assert legacy_id not in {c["id"] for c in list_a}
    list_admin = client.get("/chats", headers=admin_h).json()
    assert legacy_id not in {c["id"] for c in list_admin}
    db = SessionLocal()
    try:
        db.query(Chat).filter(Chat.id == legacy_id).delete()
        db.commit()
    finally:
        db.close()


def test_chat_kind_filter_respects_owner():
    name_a, h_a = make_user("employee")
    name_b, h_b = make_user("employee")
    create_chat(h_a, "A general")
    create_chat(h_b, "B general")
    list_a = client.get("/chats?kind=general", headers=h_a).json()
    assert all(c["kind"] == "general" for c in list_a)
    assert len(list_a) == 1
    list_b = client.get("/chats?kind=general", headers=h_b).json()
    assert len(list_b) == 1
