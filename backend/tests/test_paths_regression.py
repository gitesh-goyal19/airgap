"""Stage-4 closeout: regression tests for the two paths.py bugs found in the
Phase-5 live probes (both fixed in backend/app/workspaces/paths.py):

  1. a single path component longer than POSIX NAME_MAX (255 BYTES) but with a
     total path under WORKSPACE_MAX_PATH_LEN (512) used to reach the OS and
     surface as HTTP 500 (ENAMETOOLONG). It must be a 400 and create nothing.
     Includes a multibyte name over 255 BYTES but under 255 CHARACTERS.
  2. a JSON-body path containing ".." INSIDE a segment (e.g. "..%2Fevil.txt")
     used to be accepted as a literal filename. It must be a 400 with
     "'..' inside path segment" and create nothing.

Also documents the deliberately strict rule: harmless-looking names that
contain ".." as a substring ("notes..final.txt") are rejected too. This is a
decision (see docs/DECISIONS.md), not an accident.

Tests-first proof: MUTATE_PATHS=old monkeypatches the pre-fix helper back in;
the bug tests go RED. Default runs use the real implementation. No feature
code is touched.
"""
import os

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.config import settings

client = TestClient(app, raise_server_exceptions=False)


@pytest.fixture(autouse=True)
def isolated_root(tmp_path, monkeypatch):
    root = tmp_path / "wsdata"
    root.mkdir()
    monkeypatch.setattr(settings, "WORKSPACES_ROOT", str(root))
    yield root


@pytest.fixture(autouse=True)
def mutation_old_impl(monkeypatch):
    """MUTATE_PATHS=old — restore the pre-closeout helper for a red-state demo."""
    if os.environ.get("MUTATE_PATHS") != "old":
        yield
        return
    from pathlib import Path
    import backend.app.workspaces.router as ws_router
    from backend.app.workspaces.paths import (
        PathRejected, MAX_PATH_LEN, MAX_DEPTH,
    )

    def old_safe_resolve(workspace_root: str, rel_path: str) -> Path:
        # verbatim pre-fix logic: total length + segment equality only
        if rel_path is None or not isinstance(rel_path, str):
            raise PathRejected("empty path")
        if "\x00" in rel_path:
            raise PathRejected("null byte in path")
        if "\\" in rel_path:
            raise PathRejected("backslash in path")
        if rel_path.startswith("/") or (len(rel_path) >= 2 and rel_path[1] == ":"):
            raise PathRejected("absolute path")
        if len(rel_path) > MAX_PATH_LEN:
            raise PathRejected("path too long")
        root = Path(workspace_root).resolve()
        if rel_path == "":
            return root
        segments = rel_path.split("/")
        if any(seg in ("", ".", "..") for seg in segments):
            raise PathRejected("bad path segment")
        if len(segments) > MAX_DEPTH:
            raise PathRejected("path too deep")
        candidate = root.joinpath(*segments)
        missing: list[str] = []
        probe = candidate
        while not probe.exists():
            missing.append(probe.name)
            probe = probe.parent
        real = probe.resolve()
        for name in reversed(missing):
            real = real / name
        if real != root and root not in real.parents:
            raise PathRejected("path escapes the workspace")
        return real

    monkeypatch.setattr(ws_router, "safe_resolve", old_safe_resolve)
    yield


def _granted(make_employee):
    return make_employee(granted=True)


def _ws(user):
    import uuid
    r = client.post("/workspaces", json={"name": f"ws-{uuid.uuid4().hex[:8]}"},
                    headers=user.headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _put(user, ws, path, content="x"):
    return client.put(f"/workspaces/{ws}/file", json={"path": path, "content": content},
                      headers=user.headers)


def _files_on_disk(root, ws):
    """All files (recursively) currently below the workspace dir."""
    out = []
    base = os.path.join(str(root), ws)
    for dirpath, _dirnames, filenames in os.walk(base):
        for f in filenames:
            out.append(os.path.relpath(os.path.join(dirpath, f), base))
    return sorted(out)


def test_component_over_255_bytes_under_512_total_is_400_not_500(make_employee):
    u = _granted(make_employee)
    ws = _ws(u)
    name = "x" * 300 + ".txt"          # 304 bytes, single component, total < 512
    assert len(name) == 304
    r = _put(u, ws, name)
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text[:120]}"
    assert "path component too long" in r.text
    r = client.get(f"/workspaces/{ws}/file", params={"path": name}, headers=u.headers)
    assert r.status_code == 400
    assert _files_on_disk(settings.WORKSPACES_ROOT, ws) == [], "nothing may be created"


def test_multibyte_component_over_255_bytes_under_255_chars_is_400(make_employee):
    u = _granted(make_employee)
    ws = _ws(u)
    name = "é" * 200 + ".txt"          # 204 chars, 404 UTF-8 bytes
    assert len(name) <= 255 and len(name.encode("utf-8")) > 255
    r = _put(u, ws, name)
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text[:120]}"
    assert "path component too long" in r.text
    r = client.get(f"/workspaces/{ws}/file", params={"path": name}, headers=u.headers)
    assert r.status_code == 400
    assert _files_on_disk(settings.WORKSPACES_ROOT, ws) == [], "nothing may be created"


def test_dotdot_inside_json_body_segment_is_400_and_creates_nothing(make_employee):
    u = _granted(make_employee)
    ws = _ws(u)
    r = _put(u, ws, "..%2Fevil.txt")
    assert r.status_code == 400, f"expected 400, got {r.status_code}: {r.text[:120]}"
    assert "'..' inside path segment" in r.text
    r = client.get(f"/workspaces/{ws}/file", params={"path": "..%2Fevil.txt"},
                   headers=u.headers)
    assert r.status_code == 400
    assert _files_on_disk(settings.WORKSPACES_ROOT, ws) == [], "nothing may be created"
    outside = os.path.join(settings.WORKSPACES_ROOT, "evil.txt")
    assert not os.path.exists(outside), "nothing may be created outside the workspace"


def test_harmless_dotdot_substrings_are_deliberately_rejected(make_employee):
    """Strict rule (documented in DECISIONS.md): ANY '..' substring is rejected,
    even when it is harmless ('notes..final.txt'). This test pins the decision."""
    u = _granted(make_employee)
    ws = _ws(u)
    for name in ["notes..final.txt", "archive..2026/notes.txt", "a..b", "..."]:
        r = _put(u, ws, name)
        assert r.status_code == 400, f"{name!r}: expected 400, got {r.status_code}"
        assert "'..' inside path segment" in r.text
    assert _files_on_disk(settings.WORKSPACES_ROOT, ws) == [], "nothing may be created"
