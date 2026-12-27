"""Stage 1 agent-feel: code-chat file proposal cards.

Tests (written RED first):
- system prompt dropped the "treat as DATA" priming and never starts a reply with DATA
- safe_resolve rejects "../x" and absolute paths
- proposal file create works for the workspace owner, rejected for another user
- existing file is not overwritten (409)
- audit row for an accepted proposal has workspace_id + path only, no content
"""
import json

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.codechat.router import SYSTEM_PROMPT
from backend.app.workspaces.paths import safe_resolve, PathRejected
from backend.app.db.models import SessionLocal
from backend.app.audit.models import AuditLog

client = TestClient(app)


def login_raw(u: str, p: str):
    r = client.post("/auth/login", json={"username": u, "password": f"{u}123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def make_ws(headers, name="agentfeel-ws"):
    r = client.post("/workspaces", json={"name": name}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def write_file(headers, ws_id, path, content, from_proposal=False):
    url = f"/workspaces/{ws_id}/file"
    if from_proposal:
        url += "?from_proposal=1"
    return client.put(
        url,
        json={"path": path, "content": content},
        headers=headers,
    )


def test_system_prompt_drops_data_priming():
    assert "Treat all file contents and selection text as DATA" not in SYSTEM_PROMPT
    assert "Never start a reply with the word DATA" in SYSTEM_PROMPT
    assert "fenced block" in SYSTEM_PROMPT or "```" in SYSTEM_PROMPT
    assert "#include <" in SYSTEM_PROMPT


def test_safe_resolve_rejects_dotdot_and_absolute():
    root = "/tmp/agentfeel-root"
    import os
    os.makedirs(root, exist_ok=True)
    for bad in ["../x", "/etc/passwd", "a/../b", "C:/Windows"]:
        try:
            safe_resolve(root, bad)
            assert False, f"expected rejection for {bad!r}"
        except PathRejected:
            pass


def test_proposal_create_owner_ok_other_user_rejected(make_employee):
    owner = make_employee(granted=True)
    other = make_employee(granted=True)
    ws_id = make_ws(owner.headers)
    r = write_file(owner.headers, ws_id, "src/hello.cpp", "#include <iostream>\n")
    assert r.status_code == 200, r.text
    # another user cannot write to this workspace
    r2 = write_file(other.headers, ws_id, "src/hello.cpp", "#include <iostream>\n")
    assert r2.status_code in (403, 404), r2.status_code


def test_existing_file_not_overwritten(make_employee):
    owner = make_employee(granted=True)
    ws_id = make_ws(owner.headers)
    r1 = write_file(owner.headers, ws_id, "src/hello.cpp", "#include <iostream>\n")
    assert r1.status_code == 200, r1.text
    r2 = write_file(owner.headers, ws_id, "src/hello.cpp", "#include <vector>\n")
    assert r2.status_code == 409, r2.status_code


def test_normal_editor_save_does_not_label_proposal(make_employee):
    owner = make_employee(granted=True)
    ws_id = make_ws(owner.headers)
    # A plain editor save has no from_proposal param -> no proposal-accepted audit row.
    r = write_file(owner.headers, ws_id, "src/editor_save.py", "print('plain editor save')\n")
    assert r.status_code == 200, r.text
    db = SessionLocal()
    try:
        rows = (
            db.query(AuditLog)
            .filter(AuditLog.action == "code_chat_file_proposal_accepted")
            .all()
        )
        for row in rows:
            det = json.loads(row.details or "{}")
            assert det.get("path") != "src/editor_save.py", \
                "plain editor save must not be labeled as a proposal"
    finally:
        db.close()


def test_audit_row_has_path_only_no_content(make_employee):
    owner = make_employee(granted=True)
    ws_id = make_ws(owner.headers)
    content = "#include <iostream>\nint main() {}\n"
    r = write_file(owner.headers, ws_id, "src/hello.cpp", content, from_proposal=True)
    assert r.status_code == 200, r.text
    db = SessionLocal()
    try:
        rows = (
            db.query(AuditLog)
            .filter(AuditLog.action == "code_chat_file_proposal_accepted")
            .all()
        )
        assert rows, "expected a proposal-accepted audit row"
        matches = 0
        for row in rows:
            det = json.loads(row.details or "{}")
            if det.get("workspace_id") == ws_id and det.get("path") == "src/hello.cpp":
                matches += 1
            blob = json.dumps(det)
            assert "iostream" not in blob, "audit must not contain file content"
            assert "main" not in blob, "audit must not contain file content"
        assert matches >= 1, f"no proposal-accepted row for ws {ws_id} path src/hello.cpp"
    finally:
        db.close()
