"""Stage 3: Run button — code execution in workspace sandbox.

Tests written BEFORE implementation (RED). Covers:
- path escape (../, absolute) rejected
- non-owner gets 404
- unsupported extension rejected
- Docker unavailable fails closed (if Docker down)
- network blocked inside container (strict egress)
- infinite loop killed at timeout
- output over 64 KB truncated
- workspace stays unchanged after a run
- audit row has no output (workspace_id, path, language, exit_code, duration_ms only)
- C++ tests skipped with clear message if airgap-sandbox-cpp image absent
"""
import hashlib
import json
import os
import sqlite3
import time
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.config import settings

client = TestClient(app)
client500 = TestClient(app, raise_server_exceptions=False)

ADMIN_USER, ADMIN_PASS = "admin", "admin123"


def login(u, p):
    r = client.post("/auth/login", json={"username": u, "password": p})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def grant(admin_headers, username, on=True):
    r = client.put(f"/features/grants/{username}", json={"code_workspace": on},
                   headers=admin_headers)
    assert r.status_code == 200, r.text


def mkws(u, name=None):
    r = client.post("/workspaces", json={"name": name or f"ws-{uuid.uuid4().hex[:8]}"},
                    headers=u.headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def put_file(ws_id, path, content, headers):
    return client.put(f"/workspaces/{ws_id}/file",
                      json={"path": path, "content": content}, headers=headers)


def run_file(ws_id, path, headers, stdin=""):
    return client.post(f"/workspaces/{ws_id}/run",
                       json={"path": path, "stdin": stdin}, headers=headers)


def audit_rows(headers, action=None):
    params = {}
    if action:
        params["action"] = action
    rows = client.get("/audit", params=params, headers=headers).json()
    if not isinstance(rows, list):
        return []
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        d = r.get("details", {})
        if isinstance(d, str):
            d = json.loads(d)
        r["details"] = d
        out.append(r)
    return out


def docker_available():
    import docker
    try:
        docker.from_env().ping()
        return True
    except Exception:
        return False


def cpp_image_available():
    import docker
    try:
        client = docker.from_env()
        client.images.get("airgap-sandbox-cpp")
        return True
    except Exception:
        return False


# ---------- tests ----------

def test_path_escape_rejected(admin_headers, make_employee):
    """../ and absolute paths must be rejected with 400 before touching Docker."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    for bad in ["../etc/passwd", "/etc/passwd", "a/../b", "C:\\Windows",
                "~/../../etc/passwd", "..%2Fetc%2Fpasswd"]:
        r = run_file(ws_id, bad, u.headers)
        assert r.status_code == 400, f"{bad!r} should be 400, got {r.status_code}: {r.text}"


def test_nonexistent_file_404(admin_headers, make_employee):
    """Running a file that does not exist returns 404."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    r = run_file(ws_id, "nonexistent.py", u.headers)
    assert r.status_code == 404, r.text


def test_unsupported_extension_rejected(admin_headers, make_employee):
    """Only .py, .c, .cpp are allowed."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "foo.xyz", "print(1)", u.headers)
    r = run_file(ws_id, "foo.xyz", u.headers)
    assert r.status_code == 400, r.text


def test_non_owner_404(admin_headers, make_employee):
    """Another user cannot run a file in my workspace."""
    owner = make_employee(granted=True)
    other = make_employee(granted=True)
    ws_id = mkws(owner)
    put_file(ws_id, "hello.py", "print(1)", owner.headers)
    r = run_file(ws_id, "hello.py", other.headers)
    assert r.status_code == 404, r.text


def test_workspace_unchanged_after_run(admin_headers, make_employee):
    """Running a file must not modify workspace files."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "hello.py", "print('hello')", u.headers)
    ws_root = os.path.join(settings.WORKSPACES_ROOT, ws_id)
    target = os.path.join(ws_root, "hello.py")
    original_hash = hashlib.sha256(open(target, "rb").read()).hexdigest()
    run_file(ws_id, "hello.py", u.headers)
    new_hash = hashlib.sha256(open(target, "rb").read()).hexdigest()
    assert original_hash == new_hash, "workspace file was modified by run"


def test_audit_row_has_no_content(admin_headers, make_employee):
    """Audit row for a run contains workspace_id, path, language, exit_code,
    duration_ms only — never file content or stdout."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "hello.py", "print('hello')", u.headers)
    run_file(ws_id, "hello.py", u.headers)
    # Query audit as admin (audit endpoint requires admin)
    rows = audit_rows(admin_headers, action="workspace_run")
    assert len(rows) >= 1, f"no audit rows for action=workspace_run: {rows}"
    # Find the row for this workspace (there may be rows from other tests)
    matching = [r for r in rows if r.get("details", {}).get("workspace_id") == ws_id if isinstance(r.get("details"), dict)]
    assert len(matching) >= 1, f"no audit row for workspace {ws_id}: {rows}"
    for r in matching:
        d = r.get("details", {})
        if isinstance(d, str):
            d = json.loads(d)
        assert "workspace_id" in d
        assert "path" in d
        assert "language" in d
        assert "exit_code" in d
        assert "duration_ms" in d
        # Must NOT contain content/stdout/code
        blob = json.dumps(d)
        assert "print('hello')" not in blob, f"audit row contains file content: {d}"
        assert d["workspace_id"] == ws_id
        assert d["path"] == "hello.py"
        assert d["language"] == "python"


def test_cpp_hello_world(admin_headers, make_employee):
    """Run a C++ hello world program."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "hello.cpp",
             '#include <iostream>\nint main() { std::cout << "Hello World"; return 0; }',
             u.headers)
    r = run_file(ws_id, "hello.cpp", u.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert "Hello World" in body["stdout"], f"unexpected output: {body}"
    assert body["exit_code"] == 0, f"non-zero exit: {body}"
    assert body["language"] == "cpp"


@pytest.mark.skipif(not cpp_image_available(), reason="airgap-sandbox-cpp image not built")
def test_cpp_compile_error(admin_headers, make_employee):
    """A C++ compile error returns nonzero exit with compiler error in stderr."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "broken.cpp", "#include <iostream>\nint main() { missing semicolon", u.headers)
    r = run_file(ws_id, "broken.cpp", u.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["exit_code"] != 0, f"expected non-zero exit, got {body}"
    assert "error" in body["stderr"].lower() or "error" in body["stdout"].lower(), \
        f"expected compile error message: {body}"


def test_infinite_loop_killed(admin_headers, make_employee):
    """An infinite loop is killed at the timeout."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "loop.py", "while True: pass", u.headers)
    r = run_file(ws_id, "loop.py", u.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["timed_out"] is True, f"expected timeout, got {body}"
    assert body["exit_code"] == 124, f"expected exit 124, got {body}"


def test_output_truncated_at_64kb(admin_headers, make_employee):
    """Output over 64 KB is truncated and marked truncated=True."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    big_output = "print('x' * 70000)\n"
    put_file(ws_id, "big.py", big_output, u.headers)
    r = run_file(ws_id, "big.py", u.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["truncated"] is True, f"expected truncated=True, got {body}"
    assert len(body["stdout"]) <= 64 * 1024, f"stdout not truncated: {len(body['stdout'])} bytes"


def test_network_blocked_inside_container(admin_headers, make_employee):
    """Code running inside the container cannot reach the network."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "net.py",
             "import urllib.request; urllib.request.urlopen('http://example.com', timeout=2)",
             u.headers)
    r = run_file(ws_id, "net.py", u.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["exit_code"] != 0, f"network should be blocked, got {body}"
    assert body["stderr"] or "error" in body["stdout"].lower(), \
        f"expected network error, got {body}"

def test_python_stdin(admin_headers, make_employee):
    """Python script reading from stdin."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "echo.py",
             "import sys\nprint(sys.stdin.read().strip())",
             u.headers)
    r = run_file(ws_id, "echo.py", u.headers, stdin="hello stdin\n")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["exit_code"] == 0, f"non-zero exit: {body}"
    assert "hello stdin" in body["stdout"], f"stdin not passed: {body}"


def test_cpp_stdin_sum(admin_headers, make_employee):
    """C++ sum program reading two integers from stdin."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "sum.cpp",
             '#include <iostream>\nint main() { int a, b; std::cin >> a >> b; std::cout << "Sum: " << (a + b) << std::endl; return 0; }',
             u.headers)
    r = run_file(ws_id, "sum.cpp", u.headers, stdin="3\n4\n")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["exit_code"] == 0, f"non-zero exit: {body}"
    assert "Sum: 7" in body["stdout"], f"expected sum 7: {body}"


def test_empty_stdin_no_hint_needed(admin_headers, make_employee):
    """Program without stdin reading code does not need stdin."""
    u = make_employee(granted=True)
    ws_id = mkws(u)
    put_file(ws_id, "hello.py", "print('hello')", u.headers)
    r = run_file(ws_id, "hello.py", u.headers, stdin="")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["exit_code"] == 0, f"non-zero exit: {body}"
    assert "hello" in body["stdout"], f"expected hello: {body}"
