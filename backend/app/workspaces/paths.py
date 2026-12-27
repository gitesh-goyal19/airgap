"""ONE shared path-safety helper used by every workspace file endpoint.

Rejects: absolute paths, ".." segments (incl. already-decoded %2e variants),
null bytes, backslashes, empty segments, over-long/over-deep paths, and any
path whose REAL resolution escapes the workspace root (symlinks included).
Never creates symlinks; callers must resolve before touching the disk.
"""
import os
from pathlib import Path

from ..config import settings

MAX_PATH_LEN = settings.WORKSPACE_MAX_PATH_LEN
MAX_DEPTH = settings.WORKSPACE_MAX_DEPTH


class PathRejected(ValueError):
    """Raised for any unsafe workspace path. Message is safe to return (400)."""


def safe_resolve(workspace_root: str, rel_path: str) -> Path:
    """Validate `rel_path` and return the resolved Path under `workspace_root`.

    Raises PathRejected for anything unsafe. Components that do not exist yet
    are fine; existing components are resolved so a symlink pointing outside
    the workspace root is caught.
    """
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
    if any(".." in seg for seg in segments):
        raise PathRejected("'..' inside path segment")
    if any(len(seg.encode("utf-8")) > 255 for seg in segments):
        raise PathRejected("path component too long")
    if len(segments) > MAX_DEPTH:
        raise PathRejected("path too deep")
    candidate = root.joinpath(*segments)
    # Resolve the deepest EXISTING ancestor so symlinked dirs/files are caught,
    # then re-append the not-yet-existing tail (resolve(strict=False) is fine too,
    # but explicit ancestry keeps Windows symlink semantics predictable).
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


def ensure_no_symlink_creations(target: Path) -> None:
    """Defense in depth: callers must use O_CREAT|O_EXCL-style flows that
    replace, never link. Here we simply refuse if the target itself is a link."""
    if os.path.islink(target):
        raise PathRejected("symlinks are not allowed")
