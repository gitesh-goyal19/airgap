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
    """STUB until Phase 7 RAG. Returns placeholder; never real doc text."""
    if not query or len(query) > 500:
        raise ValueError("bad query")
    return {"results": [], "note": "RAG lands in Phase 7"}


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
