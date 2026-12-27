"""Stage 1: workspaces + feature grants. Tests written BEFORE implementation.

Order independence (Stage-4 closeout): every test creates its OWN users via the
`make_employee` fixture (unique names, explicit grants) and its OWN workspace;
teardown removes them. No test relies on grants/rows left behind by another test.
"""
import hashlib
import json
import os
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.config import settings

client = TestClient(app)
client500 = TestClient(app, raise_server_exceptions=False)

HIDDEN = {".git", "node_modules", "__pycache__"}


def login(u, p):
    r = client.post("/auth/login", json={"username": u, "password": p})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def grant(admin_headers, username, on=True):
    r = client.put(f"/features/grants/{username}", json={"code_workspace": on},
                   headers=admin_headers)
    assert r.status_code == 200, r.text


def audit_rows(admin_headers, action=None, **params):
    if action:
        params["action"] = action
    rows = client.get("/audit", params=params, headers=admin_headers).json()
    for r in rows:
        if isinstance(r.get("details"), str):
            r["details"] = json.loads(r["details"])
    return rows


@pytest.fixture(autouse=True)
def clean_workspace_state(tmp_path, monkeypatch):
    """Hermetic per-test on-disk root + default limits. Users are unique per
    test (make_employee), so only the disk root needs to be isolated here."""
    root = tmp_path / "wsdata"
    root.mkdir()
    monkeypatch.setattr(settings, "WORKSPACES_ROOT", str(root))
    monkeypatch.setattr(settings, "WORKSPACE_MAX_FILES", 2000)
    monkeypatch.setattr(settings, "WORKSPACE_MAX_PER_USER", 10)
    yield root


def mkws(u, name=None):
    """Create a workspace for a make_employee() user object."""
    r = client.post("/workspaces", json={"name": name or f"ws-{uuid.uuid4().hex[:8]}"},
                    headers=u.headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def put_file(ws, path, content, base_hash=None, u=None):
    body = {"path": path, "content": content}
    if base_hash is not None:
        body["base_hash"] = base_hash
    return client.put(f"/workspaces/{ws}/file", json=body, headers=u.headers)


# ---------- /features/me + grant toggle ----------

def test_features_me_admin_true_employee_false(admin_headers, make_employee):
    d = client.get("/features/me", headers=admin_headers).json()
    assert d["code_workspace"] is True
    u = make_employee()
    d = client.get("/features/me", headers=u.headers).json()
    assert d["code_workspace"] is False


def test_grant_toggle_enables_and_disables(admin_headers, make_employee):
    u = make_employee()
    assert client.get("/features/me", headers=u.headers).json()["code_workspace"] is False
    grant(admin_headers, u.name, True)
    assert client.get("/features/me", headers=u.headers).json()["code_workspace"] is True
    grant(admin_headers, u.name, False)
    assert client.get("/features/me", headers=u.headers).json()["code_workspace"] is False


def test_grant_toggle_admin_only_unknown_user_and_feature(admin_headers, make_employee):
    u = make_employee()
    r = client.put(f"/features/grants/{u.name}", json={"code_workspace": True},
                   headers=u.headers)
    assert r.status_code == 403
    r = client.put("/features/grants/ghost_user_xyz", json={"code_workspace": True},
                   headers=admin_headers)
    assert r.status_code == 404
    r = client.put(f"/features/grants/{u.name}", json={"code_workspace": "maybe"},
                   headers=admin_headers)
    assert r.status_code == 422


def test_grant_toggle_audited_without_content(admin_headers, make_employee):
    u = make_employee()
    grant(admin_headers, u.name, True)
    rows = [r for r in audit_rows(admin_headers, "feature_grants_updated")
            if r["details"].get("username") == u.name]
    assert rows and rows[0]["details"] == {
        "username": u.name, "feature": "code_workspace", "enabled": True}


# ---------- grant required ----------

def test_endpoints_require_grant(make_employee):
    u = make_employee()  # no grant
    r = client.post("/workspaces", json={"name": "x"}, headers=u.headers)
    assert r.status_code == 403 and "admin" in r.text.lower()
    r = client.get("/workspaces", headers=u.headers)
    assert r.status_code == 403 and "admin" in r.text.lower()


def test_workspace_crud_owner_only(admin_headers, make_employee):
    u = make_employee(granted=True)
    other = make_employee(granted=True)
    ws = mkws(u)
    mine = client.get("/workspaces", headers=u.headers).json()
    assert any(w["id"] == ws for w in mine)
    # another user cannot see or use it (404, no existence leak)
    r = client.get(f"/workspaces/{ws}/tree", headers=other.headers)
    assert r.status_code == 404
    r = client.delete(f"/workspaces/{ws}", headers=other.headers)
    assert r.status_code == 404
    # owner delete removes the folder
    disk = os.path.join(settings.WORKSPACES_ROOT, ws)
    assert os.path.isdir(disk)
    assert client.delete(f"/workspaces/{ws}", headers=u.headers).status_code == 200
    assert not os.path.exists(disk)
    rows = [r for r in audit_rows(admin_headers, "workspace_deleted")
            if r["details"].get("workspace_id") == ws]
    assert rows


def test_admin_lists_metadata_with_owner_exists_and_can_delete_but_not_read(
        admin_headers, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    all_rows = client.get("/workspaces", params={"all": 1}, headers=admin_headers).json()
    row = next(w for w in all_rows if w["id"] == ws)
    assert row["owner"] == u.name and row["owner_exists"] is True
    # admin cannot read files of someone else's workspace
    r = client.get(f"/workspaces/{ws}/tree", headers=admin_headers)
    assert r.status_code == 403
    r = client.get(f"/workspaces/{ws}/file", params={"path": "a.txt"}, headers=admin_headers)
    assert r.status_code == 403
    r = client.put(f"/workspaces/{ws}/file", json={"path": "a.txt", "content": "x"},
                   headers=admin_headers)
    assert r.status_code == 403
    # admin can delete it
    assert client.delete(f"/workspaces/{ws}", headers=admin_headers).status_code == 200


# ---------- path safety ----------

BAD_PATHS = [
    "../escape.txt",
    "/etc/passwd",
    "a/../../escape.txt",
    "..\\windows.txt",
    "a//b.txt",                  # empty segment
    "./a.txt",
    "a/" + "x" * 600 + ".txt",   # over-long
    "/".join(["d"] * (settings.WORKSPACE_MAX_DEPTH + 2) + ["f.txt"]),  # over-deep
    "ok\x00.txt",                # null byte
]
# encoded traversal — sent RAW so the server decodes them to ".." forms itself
BAD_RAW_PATHS = ["..%2Fescape.txt", "%2e%2e/escape.txt"]


@pytest.mark.parametrize("bad", BAD_PATHS)
def test_traversal_variants_rejected(bad, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    r = put_file(ws, bad, "hello", u=u)
    assert r.status_code == 400, (bad, r.status_code, r.text)
    r = client.get(f"/workspaces/{ws}/file", params={"path": bad}, headers=u.headers)
    assert r.status_code == 400
    # nothing written outside
    assert not os.path.exists(os.path.join(settings.WORKSPACES_ROOT, "escape.txt"))


@pytest.mark.parametrize("bad", BAD_RAW_PATHS)
def test_encoded_traversal_variants_rejected(bad, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    # raw URL query: the server decodes %2F / %2e itself, then must reject
    r = client.get(f"/workspaces/{ws}/file?path={bad}", headers=u.headers)
    assert r.status_code == 400, (bad, r.status_code, r.text)
    assert not os.path.exists(os.path.join(settings.WORKSPACES_ROOT, "escape.txt"))


def test_symlink_escape_rejected(tmp_path, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    outside = tmp_path / "outside.txt"
    outside.write_text("secret")
    link = os.path.join(settings.WORKSPACES_ROOT, ws, "link.txt")
    os.symlink(str(outside), link)
    r = client.get(f"/workspaces/{ws}/file", params={"path": "link.txt"}, headers=u.headers)
    assert r.status_code == 400
    r = put_file(ws, "link.txt", "overwrite attempt", u=u)
    assert r.status_code == 400
    assert outside.read_text() == "secret"


# ---------- content rules ----------

def test_binary_refused_415(make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    r = put_file(ws, "blob.bin", "Hello \x00\x01\xff world", u=u)
    assert r.status_code == 415
    disk = os.path.join(settings.WORKSPACES_ROOT, ws, "blob.bin")
    with open(disk, "wb") as f:
        f.write(bytes([0x00, 0xFF, 0x80]))
    r = client.get(f"/workspaces/{ws}/file", params={"path": "blob.bin"}, headers=u.headers)
    assert r.status_code == 415


def test_size_limit_413_and_max_files(monkeypatch, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    big = "x" * (settings.WORKSPACE_MAX_FILE_KB * 1024 + 1)
    assert put_file(ws, "big.txt", big, u=u).status_code == 413
    monkeypatch.setattr(settings, "WORKSPACE_MAX_FILES", 3)
    for i in range(3):
        assert put_file(ws, f"f{i}.txt", "ok", u=u).status_code == 200
    assert put_file(ws, "f4.txt", "ok", u=u).status_code == 413


def test_per_user_workspace_limit(monkeypatch, make_employee):
    u = make_employee(granted=True)
    monkeypatch.setattr(settings, "WORKSPACE_MAX_PER_USER", 2)
    for _ in range(2):
        assert client.post("/workspaces", json={"name": f"n-{uuid.uuid4().hex[:6]}"},
                           headers=u.headers).status_code == 200
    r = client.post("/workspaces", json={"name": "over"}, headers=u.headers)
    assert r.status_code == 400


# ---------- write path: hash, atomicity, conflicts ----------

def test_file_write_read_roundtrip_and_hash(make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    r = put_file(ws, "src/app.py", "print('hi')\n", u=u)
    assert r.status_code == 200
    h = r.json()["sha256"]
    assert h == hashlib.sha256(b"print('hi')\n").hexdigest()
    r = client.get(f"/workspaces/{ws}/file", params={"path": "src/app.py"}, headers=u.headers)
    assert r.json()["content"] == "print('hi')\n" and r.json()["sha256"] == h


def test_stale_base_hash_409_returns_current(make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    h1 = put_file(ws, "a.txt", "v1", u=u).json()["sha256"]
    # second writer wins the race first
    h2 = put_file(ws, "a.txt", "v2", base_hash=h1, u=u).json()["sha256"]
    r = put_file(ws, "a.txt", "stale edit", base_hash=h1, u=u)
    assert r.status_code == 409
    assert r.json()["detail"]["current_hash"] == h2
    # creating with a base_hash on a nonexistent file -> 409 too
    r = put_file(ws, "brandnew.txt", "x", base_hash="deadbeef", u=u)
    assert r.status_code == 409


def test_atomic_write_leaves_no_temp_file_on_failure(monkeypatch, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    h1 = put_file(ws, "a.txt", "v1", u=u).json()["sha256"]
    disk = os.path.join(settings.WORKSPACES_ROOT, ws)
    import backend.app.workspaces.router as router
    real_replace = os.replace

    def boom(*a, **k):
        raise OSError("disk full")

    monkeypatch.setattr(router.os, "replace", boom)
    r = client500.put(f"/workspaces/{ws}/file",
                      json={"path": "a.txt", "content": "v2", "base_hash": h1},
                      headers=u.headers)
    monkeypatch.setattr(router.os, "replace", real_replace)
    assert r.status_code >= 500
    leftovers = [f for f in os.listdir(disk) if f.startswith(".tmp-")]
    assert leftovers == []
    with open(os.path.join(disk, "a.txt")) as f:
        assert f.read() == "v1"


# ---------- entries: create / rename / delete / tree ----------

def test_entry_create_rename_delete_and_conflicts(make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    r = client.post(f"/workspaces/{ws}/entry", json={"path": "notes/todo.txt", "type": "file"},
                    headers=u.headers)
    assert r.status_code == 200
    r = client.post(f"/workspaces/{ws}/entry", json={"path": "docs", "type": "folder"},
                    headers=u.headers)
    assert r.status_code == 200
    # duplicate file -> 409, duplicate folder -> 409
    assert client.post(f"/workspaces/{ws}/entry", json={"path": "notes/todo.txt", "type": "file"},
                       headers=u.headers).status_code == 409
    assert client.post(f"/workspaces/{ws}/entry", json={"path": "docs", "type": "folder"},
                       headers=u.headers).status_code == 409
    # rename
    r = client.patch(f"/workspaces/{ws}/entry",
                     json={"path": "notes/todo.txt", "new_path": "notes/done.txt"},
                     headers=u.headers)
    assert r.status_code == 200
    # rename onto existing -> 409, never overwrite
    put_file(ws, "notes/exists.txt", "target", u=u)
    r = client.patch(f"/workspaces/{ws}/entry",
                     json={"path": "notes/done.txt", "new_path": "notes/exists.txt"},
                     headers=u.headers)
    assert r.status_code == 409
    with open(os.path.join(settings.WORKSPACES_ROOT, ws, "notes/exists.txt")) as f:
        assert f.read() == "target"
    # move into folder
    r = client.patch(f"/workspaces/{ws}/entry",
                     json={"path": "notes/done.txt", "new_path": "docs/done.txt"},
                     headers=u.headers)
    assert r.status_code == 200
    # delete folder recursively
    assert client.delete(f"/workspaces/{ws}/entry", params={"path": "notes"},
                         headers=u.headers).status_code == 200
    assert not os.path.exists(os.path.join(settings.WORKSPACES_ROOT, ws, "notes"))


def test_tree_lazy_one_level_folders_first_hides_dirs(make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    put_file(ws, "zfile.txt", "z", u=u)
    put_file(ws, "afile.txt", "a", u=u)
    put_file(ws, "sub/inner.txt", "i", u=u)
    put_file(ws, ".git/config", "g", u=u)
    put_file(ws, "node_modules/pkg/index.js", "n", u=u)
    put_file(ws, "__pycache__/x.pyc", "p", u=u)
    r = client.get(f"/workspaces/{ws}/tree", headers=u.headers)
    entries = r.json()["entries"]
    names = [e["name"] for e in entries]
    assert names == ["sub", "afile.txt", "zfile.txt"]  # folders first, hidden gone
    assert entries[0]["type"] == "folder"
    # one level only: inner.txt is not listed
    r = client.get(f"/workspaces/{ws}/tree", params={"path": "sub"}, headers=u.headers)
    assert [e["name"] for e in r.json()["entries"]] == ["inner.txt"]


def test_audit_details_never_contain_content(admin_headers, make_employee):
    u = make_employee(granted=True)
    ws = mkws(u)
    marker = "SUPER-SECRET-CONTENT-XYZ"
    put_file(ws, "a.txt", marker, u=u)
    client.post(f"/workspaces/{ws}/entry", json={"path": "b.txt", "type": "file"},
                headers=u.headers)
    client.delete(f"/workspaces/{ws}/entry", params={"path": "b.txt"}, headers=u.headers)
    rows = audit_rows(admin_headers)
    ws_actions = [r for r in rows if str(r["action"]).startswith("workspace") or
                  str(r["action"]).startswith("file") or str(r["action"]).startswith("entry")]
    assert ws_actions, "expected workspace audit rows"
    for r in ws_actions:
        assert marker not in r["details"]


def test_denied_attempts_audited_with_path_and_size_only(admin_headers, make_employee):
    u = make_employee(granted=True)
    other = make_employee(granted=True)
    ws = mkws(u)
    r = put_file(ws, "a.txt", "hi", u=other)
    assert r.status_code == 404
    rows = [r for r in audit_rows(admin_headers, "workspace_denied")
            if r["details"].get("path") == "a.txt"]
    assert rows and "hi" not in str(rows[0]["details"])


# ---------- startup guard ----------

def test_startup_guard_on_workspaces_root():
    from backend.app.config import Settings
    with pytest.raises(Exception):
        Settings(WORKSPACES_ROOT="./backend/data")
    with pytest.raises(Exception):
        Settings(WORKSPACES_ROOT="./frontend/data")
    with pytest.raises(Exception):
        Settings(WORKSPACES_ROOT="./workspace", AGENT_WORKSPACE="./workspace")
