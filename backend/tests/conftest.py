"""Test-suite-wide environment. Forces the LLM upstream unreachable so every
test runs against the deterministic offline echo path, regardless of whether a
real Ollama server is running on this machine.

Implemented as a SCOPED autouse fixture: monkeypatch reverts the env vars after
every test, so nothing leaks between tests or out of the pytest process.
Must run before the app imports — env() at import time only sets JWT_SECRET
(read at app import); LLM_BASE_URL is read per-request by the routers.

Also provides the Stage-4 closeout fixtures used by the code-chat/workspace
test files: every test gets its OWN freshly created user (unique name), an
optional code_workspace grant, and full teardown — no reliance on state left
behind by other tests.
"""
import os
import tempfile
import uuid
from types import SimpleNamespace

os.environ.setdefault("JWT_SECRET", "test-secret")
# Force pytest onto a throwaway sqlite DB so the suite never touches airgap.db
# (the dev server shares airgap.db with TestClient(app)). Must be set before any
# backend import.
os.environ["DATABASE_URL"] = "sqlite:///" + tempfile.mkstemp(suffix=".db")[1]
os.environ["WORKSPACES_ROOT"] = tempfile.mkdtemp()
os.environ["AGENT_WORKSPACE"] = tempfile.mkdtemp()

# Guard: tests must never run against the real airgap.db or the real
# workspaces_data folder. The dev server shares airgap.db with TestClient(app).
_test_db_url = os.environ["DATABASE_URL"]
assert "airgap.db" not in _test_db_url, f"DATABASE_URL must not point at airgap.db: {_test_db_url}"
assert os.path.realpath(os.environ["WORKSPACES_ROOT"]) != os.path.realpath(
    "./workspaces_data"
), "WORKSPACES_ROOT must not be the real workspaces_data"
assert os.path.realpath(os.environ["AGENT_WORKSPACE"]) != os.path.realpath(
    "./workspace"
), "AGENT_WORKSPACE must not be the real workspace"

import pytest

# Seeded accounts (created by the app's seed routine, never by tests).
ADMIN_USER, ADMIN_PASS = "admin", "admin123"


@pytest.fixture(scope="session", autouse=True)
def _temp_db_schema():
    """Create the schema on the temp test DB (NOT airgap.db) and seed admin/employee.

    Imports backend.app.main (which calls init_db() -> Base.metadata.create_all on
    the temp engine, not init_db()'s migration helpers that hardcode ./airgap.db).
    Seeds admin/employee by reusing scripts/seed.py logic (SEEDS + hash_pw) rather
    than a copy.
    """
    import backend.app.main  # noqa: F401  (imports all models, runs init_db on temp engine)

    from backend.app.db.models import SessionLocal
    from scripts.seed import SEEDS, hash_pw
    from backend.app.auth.models import User, Role

    db = SessionLocal()
    try:
        for name in ("admin", "employee"):
            if not db.query(Role).get(name):
                db.add(Role(name=name))
        db.commit()
        for username, pw, roles in SEEDS:
            u = db.query(User).filter(User.username == username).first()
            if not u:
                u = User(username=username, password_hash=hash_pw(pw))
                db.add(u)
                db.commit()
                db.refresh(u)
            u.roles = [db.query(Role).get(r) for r in roles]
            db.commit()
    finally:
        db.close()


@pytest.fixture(autouse=True)
def _offline_llm(monkeypatch):
    """Scoped per test: LLM upstream unreachable -> routers use the offline echo.
    chat/router.py reads os.environ per request; codechat reads the settings
    object, so both surfaces are patched (and reverted) per test."""
    monkeypatch.setenv("LLM_BASE_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("LLM_MODEL", "test-model")
    from backend.app.config import settings
    monkeypatch.setattr(settings, "LLM_BASE_URL", "http://127.0.0.1:9")
    monkeypatch.setattr(settings, "LLM_MODEL", "test-model")


@pytest.fixture
def admin_headers():
    """Bootstrap only: login to the seeded admin (exists independently of tests)."""
    from fastapi.testclient import TestClient
    from backend.app.main import app
    c = TestClient(app)
    r = c.post("/auth/login", json={"username": ADMIN_USER, "password": ADMIN_PASS})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def make_employee(admin_headers):
    """Factory: create a UNIQUE employee for this test (never shared).

    Usage: `u = make_employee()` (no grant) or `make_employee(granted=True)`.
    Returns an object with `.name`, `.password`, `.headers`. All users,
    workspaces, code chats and grants created through this fixture are deleted
    during teardown — tests never depend on leftovers from other tests.
    """
    from fastapi.testclient import TestClient
    from backend.app.main import app
    from backend.app.db.models import SessionLocal, CodeChat, CodeMessage
    from backend.app.workspaces.models import Workspace, FeatureGrant
    from backend.app.auth.models import User

    c = TestClient(app)
    made: list[SimpleNamespace] = []

    def _make(granted: bool = False, roles: tuple[str, ...] = ("employee",)):
        name = f"tuser_{uuid.uuid4().hex[:10]}"
        pw = f"{name}-pw"
        r = c.post("/auth/users",
                   json={"username": name, "password": pw, "roles": list(roles)},
                   headers=admin_headers)
        assert r.status_code in (200, 201), r.text
        lr = c.post("/auth/login", json={"username": name, "password": pw})
        assert lr.status_code == 200, lr.text
        h = {"Authorization": f"Bearer {lr.json()['access_token']}"}
        if granted:
            g = c.put(f"/features/grants/{name}", json={"code_workspace": True},
                      headers=admin_headers)
            assert g.status_code == 200, g.text
        obj = SimpleNamespace(name=name, password=pw, headers=h, granted=granted)
        made.append(obj)
        return obj

    yield _make

    # teardown (rule: delete every throwaway row this test created)
    names = {o.name for o in made}
    if names:
        rows = c.get("/workspaces", params={"all": 1}, headers=admin_headers).json()
        for w in rows:
            if w["owner"] in names:
                c.delete(f"/workspaces/{w['id']}", headers=admin_headers)
        db = SessionLocal()
        try:
            for o in made:
                ids = [i[0] for i in db.query(CodeChat.id)
                       .filter(CodeChat.owner == o.name).all()]
                if ids:
                    db.query(CodeMessage).filter(
                        CodeMessage.code_chat_id.in_(ids)
                    ).delete(synchronize_session=False)
                db.query(CodeChat).filter(CodeChat.owner == o.name).delete(
                    synchronize_session=False)
                db.query(FeatureGrant).filter(
                    FeatureGrant.username == o.name).delete(synchronize_session=False)
                db.query(Workspace).filter(
                    Workspace.owner == o.name).delete(synchronize_session=False)
                u = db.query(User).filter(User.username == o.name).first()
                if u:
                    u.roles = []
                    db.delete(u)
            db.commit()
        finally:
            db.close()


def test_conftest_uses_temp_db():
    """Guard: the test engine must point at a throwaway sqlite file, never
    airgap.db, and the workspaces root must not be the real workspaces_data."""
    from backend.app.db.models import engine

    url = str(engine.url)
    assert "airgap.db" not in url, f"test engine still points at airgap.db: {url}"
    assert os.path.realpath(os.environ["WORKSPACES_ROOT"]) != os.path.realpath(
        "./workspaces_data"
    ), "WORKSPACES_ROOT is the real workspaces_data"
    assert os.path.realpath(os.environ["AGENT_WORKSPACE"]) != os.path.realpath(
        "./workspace"
    ), "AGENT_WORKSPACE is the real workspace"
