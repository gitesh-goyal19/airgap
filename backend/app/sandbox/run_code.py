"""Phase 0 spike: sandboxed run_code() prototype.

Docker path (acceptance): throwaway container, no network, limits, RO + scratch,
non-root, cap-drop, no-new-privileges, removed after run.
Fallback (no Docker on this Mac yet): subprocess with timeout, documents the gap.
"""
from __future__ import annotations
import subprocess, tempfile, os, time

DOCKER_FLAGS = [
    "--network", "none",
    "--memory", "512m",
    "--cpus", "1",
    "--pids-limit", "100",
    "--read-only",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--user", "1000",
]

def run_code_docker(code: str, timeout_s: int = 10) -> dict:
    """Run code in a throwaway container. Requires Docker. Not yet proven here."""
    import docker  # pip install docker (Phase 4)
    client = docker.from_env()
    t0 = time.time()
    try:
        out = client.containers.run(
            "python:3.13-slim", f"python -c {code!r}",
            network_mode="none", mem_limit="512m", nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True, cap_drop=["ALL"],
            security_opt=["no-new-privileges"], user="1000",
            remove=True, stdout=True, stderr=True,
        )
        return {"exit_code": 0, "stdout": out.decode()[:4000], "stderr": "",
                "duration_ms": int((time.time()-t0)*1000), "timed_out": False}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time()-t0)*1000), "timed_out": "timeout" in str(e).lower()}

def run_code_fallback(code: str, timeout_s: int = 10) -> dict:
    """Local timeout prototype only — NOT a sandbox (documents the gap)."""
    t0 = time.time()
    try:
        p = subprocess.run(["python3", "-c", code], capture_output=True,
                           text=True, timeout=timeout_s)
        return {"exit_code": p.returncode, "stdout": p.stdout[:4000],
                "stderr": p.stderr[:2000],
                "duration_ms": int((time.time()-t0)*1000), "timed_out": False}
    except subprocess.TimeoutExpired:
        return {"exit_code": 124, "stdout": "", "stderr": "timeout",
                "duration_ms": timeout_s*1000, "timed_out": True}
