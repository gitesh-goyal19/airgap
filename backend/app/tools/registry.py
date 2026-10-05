"""Phase 5: tool registry with risk levels + arg validation."""
from ..sandbox.run_code import run_code
import os

WORKSPACE = os.environ.get("AGENT_WORKSPACE", "./workspace")


def _in_workspace(path: str) -> str:
    base = os.path.abspath(WORKSPACE)
    full = os.path.abspath(os.path.join(base, path))
    if full != base and not full.startswith(base + os.sep):
        raise ValueError("path escapes workspace")
    return full


def docs_search(query: str) -> dict:
    """Phase 7: real retrieval. NOTE: caller must pass user roles for filtering;
    direct calls without roles see nothing (fail-closed)."""
    return _docs_search_impl(query, roles=None)


def _docs_search_impl(query: str, roles: list[str] | None) -> dict:
    if not query or len(query) > 500:
        raise ValueError("bad query")
    if not roles:
        return {"results": [], "note": "no roles -> no access"}
    from ..db.models import SessionLocal
    from ..documents.models import Document, Chunk, embed, cosine
    db = SessionLocal()
    try:
        docs = db.query(Document).all()
        visible = {d.id: d for d in docs if set(roles) & set(d.allowed_roles.split(","))}
        q = embed(query)
        scored = []
        for c in db.query(Chunk).filter(Chunk.document_id.in_(visible)).all() if visible else []:
            vec = [float(x) for x in c.embedding.split()]
            scored.append((cosine(q, vec), c))
        scored.sort(key=lambda s: -s[0])
        return {"results": [{"doc": visible[c.document_id].name,
                             "text": c.text[:500]} for _, c in scored[:3]]}
    finally:
        db.close()


def run_python(code: str) -> dict:
    if not code or len(code) > 20000:
        raise ValueError("bad code")
    return run_code(code)


def write_file(path: str, content: str) -> dict:
    if not path or len(content) > 100000:
        raise ValueError("bad args")
    full = _in_workspace(path)
    os.makedirs(os.path.dirname(full) or ".", exist_ok=True)
    with open(full, "w") as f:
        f.write(content)
    return {"written": path}


def delete_file(path: str) -> dict:
    full = _in_workspace(path)
    if not os.path.exists(full):
        raise ValueError("no such file")
    os.remove(full)
    return {"deleted": path}


TOOLS = {
    "docs_search": {"fn": docs_search, "risk": "low"},
    "run_python": {"fn": run_python, "risk": "medium"},
    "write_file": {"fn": write_file, "risk": "high"},
    "delete_file": {"fn": delete_file, "risk": "high"},
}

# Agent -> allowed tools + allowed roles (stub data per workflow)
AGENTS = {
    "docs": {"tools": ["docs_search"], "roles": ["admin", "manager", "employee"]},
    "code": {"tools": ["run_python"], "roles": ["admin", "manager", "employee"]},
    "files": {"tools": ["write_file", "delete_file"], "roles": ["admin", "manager"]},
}
