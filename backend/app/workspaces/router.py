"""Stage 1: workspace CRUD + file endpoints. Login + code_workspace grant + owner only.

Admins may list metadata (with owner_exists) and delete any workspace, but may
NEVER read another user's workspace files (see docs/DECISIONS.md).
"""
import hashlib
import os
import shutil
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit.models import record as audit_record
from ..auth.models import User
from ..auth.security import current_user
from ..config import settings
from ..db.models import get_db
from .models import FeatureGrant, Workspace
from .paths import PathRejected, safe_resolve
from ..sandbox.run_code import run_code_file as run_file_in_sandbox, _detect_language, ALLOWED_EXTENSIONS

router = APIRouter()

HIDDEN_DIRS = {".git", "node_modules", "__pycache__"}
GRANT_FEATURE = "code_workspace"


class WorkspaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class FileIn(BaseModel):
    path: str
    content: str
    base_hash: str | None = None


class EntryIn(BaseModel):
    path: str
    type: str = Field(pattern="^(file|folder)$")


class EntryPatch(BaseModel):
    path: str
    new_path: str


def is_admin(user: dict) -> bool:
    return "admin" in user.get("roles", [])


def has_code_grant(user: dict, db: Session) -> bool:
    if is_admin(user):
        return True
    return db.query(FeatureGrant).filter(
        FeatureGrant.username == user["sub"], FeatureGrant.feature == GRANT_FEATURE).first() is not None


def _denied(db: Session, user: dict, endpoint: str, path: str | None = None, nbytes: int | None = None):
    details: dict = {"endpoint": endpoint}
    if path is not None:
        details["path"] = path
    if nbytes is not None:
        details["bytes"] = nbytes
    audit_record(db, user["sub"], "workspace_denied", details)


def require_grant(user: dict = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    if not has_code_grant(user, db):
        _denied(db, user, "grant_required")
        raise HTTPException(403, "Code workspace is not enabled for you — ask an admin to enable it.")
    return user


def own_workspace(ws_id: str, user: dict, db: Session, endpoint: str) -> Workspace:
    """Owner-only workspace fetch (admins: metadata/delete only). 404 hides existence."""
    ws = db.get(Workspace, ws_id)
    if not ws or ws.owner != user["sub"]:
        _denied(db, user, endpoint)
        raise HTTPException(404, "no such workspace")
    return ws


def count_files(root: str) -> int:
    total = 0
    for _, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in HIDDEN_DIRS and not os.path.islink(os.path.join(_, d))]
        total += len(files)
    return total


def read_text_file(path: str) -> str:
    with open(path, "rb") as f:
        data = f.read()
    if len(data) > settings.WORKSPACE_MAX_FILE_KB * 1024:
        raise HTTPException(413, "file too large")
    if b"\x00" in data:
        raise HTTPException(415, "binary files are not supported")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(415, "only UTF-8 text files are supported")


def _mkdir_ws(ws_id: str) -> str:
    root = os.path.join(settings.WORKSPACES_ROOT, ws_id)
    os.makedirs(root, exist_ok=True)
    return root


# ---------- workspaces ----------

@router.post("/workspaces")
def create_workspace(body: WorkspaceIn, user: dict = Depends(require_grant),
                     db: Session = Depends(get_db)):
    name = body.name.strip()
    if not (1 <= len(name) <= 60):
        raise HTTPException(422, "name must be 1-60 characters")
    if db.query(Workspace).filter(Workspace.owner == user["sub"]).count() >= settings.WORKSPACE_MAX_PER_USER:
        raise HTTPException(400, "workspace limit reached")
    ws = Workspace(id=uuid.uuid4().hex, owner=user["sub"], name=name,
                   created_at=datetime.now(timezone.utc))
    db.add(ws)
    db.commit()
    _mkdir_ws(ws.id)  # folder = WORKSPACES_ROOT/<id>/ — user name never in a path
    audit_record(db, user["sub"], "workspace_created", {"workspace_id": ws.id, "name": name})
    return {"id": ws.id, "owner": ws.owner, "name": ws.name, "created_at": ws.created_at.isoformat()}


@router.get("/workspaces")
def list_workspaces(all: int = 0, user: dict = Depends(require_grant), db: Session = Depends(get_db)):
    if all and is_admin(user):
        rows = db.query(Workspace).order_by(Workspace.created_at.desc()).all()
    else:
        rows = db.query(Workspace).filter(Workspace.owner == user["sub"]) \
            .order_by(Workspace.created_at.desc()).all()
    usernames = {w.owner for w in rows}
    existing = {u for (u,) in db.query(User.username).filter(User.username.in_(usernames))} if usernames else set()
    return [{"id": w.id, "owner": w.owner, "name": w.name, "created_at": w.created_at.isoformat(),
             "owner_exists": w.owner in existing}
            for w in rows]


@router.delete("/workspaces/{ws_id}")
def delete_workspace(ws_id: str, user: dict = Depends(require_grant), db: Session = Depends(get_db)):
    ws = db.get(Workspace, ws_id)
    if not ws:
        raise HTTPException(404, "no such workspace")
    if ws.owner != user["sub"] and not is_admin(user):
        _denied(db, user, "workspace_delete")
        raise HTTPException(404, "no such workspace")
    db.delete(ws)
    db.commit()
    root = os.path.join(settings.WORKSPACES_ROOT, ws_id)
    if os.path.isdir(root):
        shutil.rmtree(root)
    audit_record(db, user["sub"], "workspace_deleted", {"workspace_id": ws_id, "owner": ws.owner})
    return {"ok": True}


def _existing_ws(ws_id: str, user: dict, db: Session, endpoint: str,
                 path: str | None = None, nbytes: int | None = None) -> Workspace:
    """Workspace for FILE endpoints: owner only; even admins are refused (403)."""
    ws = db.get(Workspace, ws_id)
    if not ws:
        raise HTTPException(404, "no such workspace")
    if ws.owner == user["sub"]:
        return ws
    _denied(db, user, endpoint, path=path, nbytes=nbytes)
    if is_admin(user):
        raise HTTPException(403, "admins may not read other users' workspace files")
    raise HTTPException(404, "no such workspace")


# ---------- tree / files ----------

@router.get("/workspaces/{ws_id}/tree")
def tree(ws_id: str, path: str = "", user: dict = Depends(require_grant), db: Session = Depends(get_db)):
    ws = _existing_ws(ws_id, user, db, "tree", path=path)
    try:
        target = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, path)
    except PathRejected as e:
        _denied(db, user, "tree", path=path)
        raise HTTPException(400, str(e))
    if not os.path.isdir(target):
        raise HTTPException(404, "no such folder")
    folders, files = [], []
    for name in os.listdir(target):
        if name in HIDDEN_DIRS:
            continue
        full = os.path.join(target, name)
        if os.path.isdir(full) and not os.path.islink(full):
            folders.append({"name": name, "type": "folder", "size": None})
        elif os.path.isfile(full):
            files.append({"name": name, "type": "file", "size": os.path.getsize(full)})
    return {"path": path,
            "entries": sorted(folders, key=lambda e: e["name"].lower()) + sorted(files, key=lambda e: e["name"].lower())}


@router.get("/workspaces/{ws_id}/file")
def read_file(ws_id: str, path: str, user: dict = Depends(require_grant), db: Session = Depends(get_db)):
    ws = _existing_ws(ws_id, user, db, "read_file", path=path)
    try:
        target = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, path)
        if os.path.islink(target):
            raise PathRejected("symlinks are not allowed")
    except PathRejected as e:
        _denied(db, user, "read_file", path=path)
        raise HTTPException(400, str(e))
    if not os.path.isfile(target):
        raise HTTPException(404, "no such file")
    content = read_text_file(str(target))
    with open(target, "rb") as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    return {"path": path, "content": content, "sha256": sha}


@router.put("/workspaces/{ws_id}/file")
def write_file(ws_id: str, body: FileIn, user: dict = Depends(require_grant),
               db: Session = Depends(get_db), from_proposal: bool = False):
    nbytes = len(body.content.encode("utf-8"))
    ws = _existing_ws(ws_id, user, db, "write_file", path=body.path, nbytes=nbytes)
    try:
        target = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, body.path)
        if os.path.islink(target):
            raise PathRejected("symlinks are not allowed")
    except PathRejected as e:
        _denied(db, user, "write_file", path=body.path, nbytes=nbytes)
        raise HTTPException(400, str(e))
    if nbytes > settings.WORKSPACE_MAX_FILE_KB * 1024:
        _denied(db, user, "write_file", path=body.path, nbytes=nbytes)
        raise HTTPException(413, "file too large")
    if "\x00" in body.content:
        _denied(db, user, "write_file", path=body.path, nbytes=nbytes)
        raise HTTPException(415, "binary files are not supported")

    current_hash = None
    if os.path.exists(target):
        if not os.path.isfile(target):
            raise HTTPException(400, "path is a folder")
        with open(target, "rb") as f:
            current_hash = hashlib.sha256(f.read()).hexdigest()
    if (body.base_hash or None) != current_hash:
        _denied(db, user, "write_file", path=body.path, nbytes=nbytes)
        raise HTTPException(409, {"message": "file changed on the server", "current_hash": current_hash})

    if current_hash is None:  # creating a new file -> enforce per-workspace file count
        root = os.path.join(settings.WORKSPACES_ROOT, ws.id)
        if count_files(root) >= settings.WORKSPACE_MAX_FILES:
            raise HTTPException(413, "file count limit reached")

    os.makedirs(os.path.dirname(target), exist_ok=True)
    tmp = os.path.join(os.path.dirname(target), f".tmp-{uuid.uuid4().hex}")
    try:
        with open(tmp, "wb") as f:
            f.write(body.content.encode("utf-8"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    sha = hashlib.sha256(body.content.encode("utf-8")).hexdigest()
    audit_record(db, user["sub"], "file_written",
                 {"workspace_id": ws.id, "path": body.path, "bytes": nbytes})
    if from_proposal:
        audit_record(db, user["sub"], "code_chat_file_proposal_accepted",
                     {"workspace_id": ws.id, "path": body.path})
    return {"path": body.path, "sha256": sha}


@router.post("/workspaces/{ws_id}/entry")
def create_entry(body: EntryIn, ws_id: str, user: dict = Depends(require_grant),
                 db: Session = Depends(get_db)):
    ws = _existing_ws(ws_id, user, db, "create_entry", path=body.path)
    try:
        target = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, body.path)
        if os.path.islink(target):
            raise PathRejected("symlinks are not allowed")
    except PathRejected as e:
        _denied(db, user, "create_entry", path=body.path)
        raise HTTPException(400, str(e))
    if os.path.lexists(target):
        raise HTTPException(409, "already exists")
    if body.type == "file":
        if count_files(os.path.join(settings.WORKSPACES_ROOT, ws.id)) >= settings.WORKSPACE_MAX_FILES:
            raise HTTPException(413, "file count limit reached")
        os.makedirs(os.path.dirname(target), exist_ok=True)
        try:
            with open(target, "x", encoding="utf-8") as f:
                pass
        except FileExistsError:
            raise HTTPException(409, "already exists")
    else:
        try:
            os.makedirs(target)
        except FileExistsError:
            raise HTTPException(409, "already exists")
    audit_record(db, user["sub"], "file_created" if body.type == "file" else "folder_created",
                 {"workspace_id": ws.id, "path": body.path, "type": body.type})
    return {"ok": True}


@router.patch("/workspaces/{ws_id}/entry")
def rename_entry(body: EntryPatch, ws_id: str, user: dict = Depends(require_grant),
                 db: Session = Depends(get_db)):
    ws = _existing_ws(ws_id, user, db, "rename_entry", path=body.new_path)
    try:
        src = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, body.path)
        dst = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, body.new_path)
        if os.path.islink(src) or os.path.islink(dst):
            raise PathRejected("symlinks are not allowed")
    except PathRejected as e:
        _denied(db, user, "rename_entry", path=body.new_path)
        raise HTTPException(400, str(e))
    if not os.path.lexists(src):
        raise HTTPException(404, "no such entry")
    if os.path.lexists(dst):
        raise HTTPException(409, "target already exists — never overwritten")
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    os.rename(src, dst)  # never overwrites: dst was verified absent
    audit_record(db, user["sub"], "entry_renamed",
                 {"workspace_id": ws.id, "path": body.path, "new_path": body.new_path})
    return {"ok": True}


@router.delete("/workspaces/{ws_id}/entry")
def delete_entry(ws_id: str, path: str, user: dict = Depends(require_grant),
                 db: Session = Depends(get_db)):
    ws = _existing_ws(ws_id, user, db, "delete_entry", path=path)
    try:
        target = safe_resolve(settings.WORKSPACES_ROOT + os.sep + ws.id, path)
        if os.path.islink(target):
            raise PathRejected("symlinks are not allowed")
    except PathRejected as e:
        _denied(db, user, "delete_entry", path=path)
        raise HTTPException(400, str(e))
    if not os.path.lexists(target):
        raise HTTPException(404, "no such entry")
    if os.path.isdir(target):
        shutil.rmtree(target)
    else:
        os.remove(target)
    audit_record(db, user["sub"], "entry_deleted", {"workspace_id": ws.id, "path": path})
    return {"ok": True}


class RunIn(BaseModel):
    path: str
    stdin: str = ""


# One active run per user (rate limiting for run endpoint)
_active_runs: dict[str, set[str]] = {}


@router.post("/workspaces/{ws_id}/run")
def run_workspace_file(ws_id: str, body: RunIn, user: dict = Depends(require_grant),
                       db: Session = Depends(get_db)):
    """Run a source file from the workspace in a sandboxed container."""
    if not has_code_grant(user, db):
        _denied(db, user, "grant_required")
        raise HTTPException(403, "Code workspace is not enabled for you — ask an admin to enable it.")
    ws = _existing_ws(ws_id, user, db, "run_file")

    # One active stream per user
    streams = _active_runs.setdefault(user["sub"], set())
    if len(streams) >= 1:
        raise HTTPException(429, "another code run is active for your account")
    streams.add(ws_id)
    try:
        # Validate language from extension
        language = _detect_language(body.path)
        if language is None:
            raise HTTPException(
                400,
                f"unsupported language: {os.path.splitext(body.path)[1]}. "
                f"Supported: {', '.join(sorted(ALLOWED_EXTENSIONS))}"
            )

        workspace_root = os.path.join(settings.WORKSPACES_ROOT, ws.id)
        res = run_file_in_sandbox(workspace_root, body.path, stdin=body.stdin)

        # Check for file-not-found or other pre-flight errors
        if res.get("backend") in ("none", "unavailable") or res.get("exit_code") == -1:
            raise HTTPException(404, res.get("stderr", "no such file"))

        # Audit: workspace_id, path, language, exit_code, duration only
        audit_record(db, user["sub"], "workspace_run",
                     {"workspace_id": ws.id, "path": body.path,
                      "language": language, "exit_code": res["exit_code"],
                      "duration_ms": res.get("duration_ms", 0)})
        return res
    finally:
        streams.discard(ws_id)
