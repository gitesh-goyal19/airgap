"""Phase 4: run_code() — Docker sandbox when available, restricted fallback otherwise.

Docker path (acceptance): throwaway python:3.13-slim, no network, 512m/1cpu,
pids-limit, read-only + tmpfs scratch, non-root, cap-drop, no-new-privileges,
removed after run.
Fallback (Docker missing): subprocess, no shell, stripped env, CPU time + memory
caps via resource limits, timeout kill, output caps. NOT net-isolated — tests
requiring isolation skip without Docker.
"""
from __future__ import annotations
import subprocess, time, os

DOCKER_IMAGE = "python:3.13-slim"
MEM_LIMIT = "512m"
TIMEOUT_DEFAULT = 10


def docker_available() -> bool:
    try:
        import docker
        docker.from_env().ping()
        return True
    except Exception:
        return False


def run_code_docker(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    import docker
    client = docker.from_env()
    t0 = time.time()
    container = None
    try:
        container = client.containers.run(
            DOCKER_IMAGE, ["python", "-c", code],
            network_mode="none", mem_limit=MEM_LIMIT, nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True,
            tmpfs={"/scratch": "size=64m,mode=1777"},
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000",
            remove=False, detach=True, stdout=True, stderr=True,
        )
        try:
            wait = container.wait(timeout=timeout_s)
            exit_code = wait.get("StatusCode", 1)
            timed_out = False
        except Exception:
            container.kill()  # wall-clock timeout -> kill runaway
            exit_code, timed_out = 124, True
        try:
            out = container.logs(stdout=True, stderr=False).decode()[:4000]
            err = container.logs(stdout=False, stderr=True).decode()[:2000]
        except Exception:
            out, err = "", ""
        return {"exit_code": exit_code, "stdout": out, "stderr": err,
                "duration_ms": int((time.time() - t0) * 1000), "timed_out": timed_out,
                "backend": "docker"}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker"}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def _limit_resources():
    try:
        import resource
        # 512MB address space, 30s CPU (backstop behind wall-clock timeout)
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
    except Exception:
        pass


def run_code_fallback(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    t0 = time.time()
    try:
        p = subprocess.run(["python3", "-c", code], capture_output=True, text=True,
                            timeout=timeout_s, shell=False,
                            env={"PATH": "/usr/bin:/bin", "PYTHONSAFEPATH": "1"},
                            preexec_fn=_limit_resources if os.name != "nt" else None)
        return {"exit_code": p.returncode, "stdout": p.stdout[:4000],
                "stderr": p.stderr[:2000],
                "duration_ms": int((time.time() - t0) * 1000), "timed_out": False,
                "backend": "fallback"}
    except subprocess.TimeoutExpired:
        return {"exit_code": 124, "stdout": "", "stderr": "timeout",
                "duration_ms": timeout_s * 1000, "timed_out": True,
                "backend": "fallback"}


def run_code(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    if len(code) > 20000:
        return {"exit_code": 1, "stdout": "", "stderr": "code too large",
                "duration_ms": 0, "timed_out": False, "backend": "none"}
    if docker_available():
        return run_code_docker(code, timeout_s)
    return run_code_fallback(code, timeout_s)


# Back-compat alias for Phase 0 spike imports
run_code_timeout_only = run_code_fallback
