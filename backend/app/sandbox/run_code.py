"""Phase 4/5: run_code() — Docker-only sandbox; FAIL CLOSED when Docker is unavailable.

Docker path (acceptance): throwaway python:3.13-slim, no network, 512m/1cpu,
pids-limit, read-only + tmpfs scratch, non-root, cap-drop, no-new-privileges,
removed after run.

`run_code()` NEVER falls back to executing on the host: without Docker it returns
backend="unavailable" with a non-zero exit code and the code is not run.
`run_code_fallback()` remains only for explicit unit tests of the resource-limit
wrapper (NOT net-isolated); it is not reachable from `run_code()`.

Every result carries `startup_error` so callers can distinguish "the container
could not start" (True; exit_code 1, error text in stderr) from "the code ran
and exited non-zero" (False; timed_out may also be set).
"""
from __future__ import annotations
import subprocess, time, os

from ..workspaces.paths import safe_resolve, PathRejected

DOCKER_IMAGE = "python:3.13-slim"
DOCKER_IMAGE_CPP = "airgap-sandbox-cpp"
MEM_LIMIT = "512m"
TIMEOUT_DEFAULT = 10
COMPILE_TIMEOUT = 20
RUN_TIMEOUT = 10
OUTPUT_LIMIT = 64 * 1024  # 64 KB output cap

ALLOWED_EXTENSIONS = {".py", ".c", ".cpp"}


def docker_available() -> bool:
    try:
        import docker
        docker.from_env().ping()
        return True
    except Exception:
        return False


def _image_available(image: str) -> bool:
    try:
        import docker
        client = docker.from_env()
        client.images.get(image)
        return True
    except Exception:
        return False


def _detect_language(path: str) -> str | None:
    """Detect language from file extension. Returns None if unsupported."""
    ext = os.path.splitext(path)[1].lower()
    if ext in {".py"}:
        return "python"
    if ext in {".c", ".cpp"}:
        return "cpp"
    return None


def run_code_docker(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    import docker
    t0 = time.time()
    container = None
    try:
        client = docker.from_env()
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
                "backend": "docker", "startup_error": False}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def run_code_docker_cpp(code: str, timeout_compile: int = COMPILE_TIMEOUT,
                        timeout_run: int = RUN_TIMEOUT) -> dict:
    """Compile and run C/C++ code in a sandboxed container.

    The workspace is mounted read-only at /workspace. Compilation output goes
    to /scratch (tmpfs). The compiled binary runs from /scratch.
    """
    import docker
    t0 = time.time()
    container = None
    run_container = None
    try:
        client = docker.from_env()
        if not _image_available(DOCKER_IMAGE_CPP):
            return {"exit_code": 1, "stdout": "",
                    "stderr": "C++ sandbox image not built. Build with: "
                              "scripts/build_sandbox_cpp.sh",
                    "duration_ms": int((time.time() - t0) * 1000),
                    "timed_out": False, "backend": "docker",
                    "startup_error": True}

        # Step 1: Compile
        container = client.containers.run(
            DOCKER_IMAGE_CPP, ["sh", "-c",
             f"g++ -o /scratch/program /workspace/src/code.cpp && echo BUILD_OK"],
            network_mode="none", mem_limit=MEM_LIMIT, nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True,
            tmpfs={"/scratch": "size=64m,mode=1777"},
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000",
            remove=False, detach=True, stdout=True, stderr=True,
        )
        try:
            wait = container.wait(timeout=timeout_compile)
            exit_code = wait.get("StatusCode", 1)
            timed_out = False
        except Exception:
            container.kill()
            exit_code, timed_out = 124, True
        try:
            compile_out = container.logs(stdout=True, stderr=False).decode()[:OUTPUT_LIMIT]
            compile_err = container.logs(stdout=False, stderr=True).decode()[:OUTPUT_LIMIT]
        except Exception:
            compile_out, compile_err = "", ""
        container.remove(force=True)

        if exit_code != 0:
            return {"exit_code": exit_code, "stdout": compile_out,
                    "stderr": compile_err,
                    "duration_ms": int((time.time() - t0) * 1000),
                    "timed_out": timed_out, "backend": "docker",
                    "startup_error": False}

        # Step 2: Run
        run_container = client.containers.run(
            DOCKER_IMAGE_CPP, ["/scratch/program"],
            network_mode="none", mem_limit=MEM_LIMIT, nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True,
            tmpfs={"/scratch": "size=64m,mode=1777"},
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000",
            remove=False, detach=True, stdout=True, stderr=True,
        )
        try:
            wait = run_container.wait(timeout=timeout_run)
            exit_code = wait.get("StatusCode", 1)
            timed_out = False
        except Exception:
            run_container.kill()
            exit_code, timed_out = 124, True
        try:
            out = run_container.logs(stdout=True, stderr=False).decode()[:OUTPUT_LIMIT]
            err = run_container.logs(stdout=False, stderr=True).decode()[:OUTPUT_LIMIT]
        except Exception:
            out, err = "", ""
        return {"exit_code": exit_code, "stdout": out, "stderr": err,
                "duration_ms": int((time.time() - t0) * 1000), "timed_out": timed_out,
                "backend": "docker", "startup_error": False}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass
        if run_container is not None:
            try:
                run_container.remove(force=True)
            except Exception:
                pass


def run_code_docker(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    import docker
    t0 = time.time()
    container = None
    try:
        client = docker.from_env()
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
                "backend": "docker", "startup_error": False}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def run_code_file(workspace_root: str, rel_path: str,
                  timeout_compile: int = COMPILE_TIMEOUT,
                  timeout_run: int = RUN_TIMEOUT,
                  stdin: str = "") -> dict:
    """Run a source file from a workspace in a sandboxed container.

    The workspace is mounted read-only at /workspace. Compile output goes to
    /scratch (tmpfs). Run cannot modify workspace files.
    """
    import docker

    # Resolve the file path safely
    try:
        abs_path = safe_resolve(workspace_root, rel_path)
    except PathRejected as e:
        return {"exit_code": 1, "stdout": "",
                "stderr": f"unsafe path: {e}",
                "duration_ms": 0, "timed_out": False,
                "backend": "none", "startup_error": True}

    if not abs_path.is_file():
        return {"exit_code": 1, "stdout": "",
                "stderr": "file not found",
                "duration_ms": 0, "timed_out": False,
                "backend": "none", "startup_error": True}

    language = _detect_language(rel_path)
    if language is None:
        return {"exit_code": 1, "stdout": "",
                "stderr": f"unsupported language: {os.path.splitext(rel_path)[1]}",
                "duration_ms": 0, "timed_out": False,
                "backend": "none", "startup_error": True}

    if not docker_available():
        return {"exit_code": -1, "stdout": "",
                "stderr": "sandbox unavailable: Docker is not available — refusing to run",
                "duration_ms": 0, "timed_out": False,
                "backend": "unavailable", "startup_error": False}

    if language == "python":
        return _run_python_file(os.path.abspath(workspace_root), rel_path, timeout_run, stdin)
    elif language == "cpp":
        return _run_cpp_file(os.path.abspath(workspace_root), rel_path, timeout_compile, timeout_run, stdin)
    else:
        return {"exit_code": 1, "stdout": "",
                "stderr": f"unsupported language: {language}",
                "duration_ms": 0, "timed_out": False,
                "backend": "none", "startup_error": True}


def _run_python_file(workspace_root: str, rel_path: str,
                     timeout_run: int = RUN_TIMEOUT,
                     stdin: str = "") -> dict:
    import docker
    t0 = time.time()
    container = None
    try:
        client = docker.from_env()
        container_path = "/workspace/" + rel_path
        # Pipe stdin via shell to avoid Docker SDK stdin complexity
        stdin_safe = stdin.replace("'", "'\\''")
        container = client.containers.run(
            DOCKER_IMAGE, ["sh", "-c",
                           f"printf '%s' '{stdin_safe}' | python {container_path}"],
            network_mode="none", mem_limit=MEM_LIMIT, nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True,
            tmpfs={"/scratch": "size=64m,mode=1777"},
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000",
            volumes={workspace_root: {"bind": "/workspace", "mode": "ro"}},
            remove=False, detach=True, stdout=True, stderr=True,
        )
        try:
            wait = container.wait(timeout=timeout_run)
            exit_code = wait.get("StatusCode", 1)
            timed_out = False
        except Exception:
            container.kill()
            exit_code, timed_out = 124, True
        try:
            raw = container.logs(stdout=True).decode()
            out = raw[:OUTPUT_LIMIT]
            err = container.logs(stdout=False, stderr=True).decode()[:OUTPUT_LIMIT]
        except Exception:
            out, err = "", ""
        return {"exit_code": exit_code, "stdout": out, "stderr": err,
                "duration_ms": int((time.time() - t0) * 1000), "timed_out": timed_out,
                "backend": "docker", "startup_error": False,
                "language": "python",
                "truncated": len(raw) > OUTPUT_LIMIT}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def _run_cpp_file(workspace_root: str, rel_path: str,
                  timeout_compile: int = COMPILE_TIMEOUT,
                  timeout_run: int = RUN_TIMEOUT,
                  stdin: str = "") -> dict:
    import docker
    t0 = time.time()
    container = None
    try:
        client = docker.from_env()
        if not _image_available(DOCKER_IMAGE_CPP):
            return {"exit_code": 1, "stdout": "",
                    "stderr": "C++ sandbox image not built. Build with: "
                              "scripts/build_sandbox_cpp.sh",
                    "duration_ms": int((time.time() - t0) * 1000),
                    "timed_out": False, "backend": "docker",
                    "startup_error": True}

        # Compile and run in same container so binary persists.
        container_path = "/workspace/" + rel_path
        base = os.path.basename(rel_path)
        bin_name = os.path.splitext(base)[0]
        src_in_scratch = f"/scratch/{base}"
        bin_container_path = f"/scratch/{bin_name}"
        # Escape stdin for shell: wrap in single quotes, escape internal quotes
        stdin_escaped = stdin.replace("'", "'\\''")
        container = client.containers.run(
            DOCKER_IMAGE_CPP, ["sh", "-c",
                             f"cp {container_path} {src_in_scratch} && "
                             f"g++ -o {bin_container_path} {src_in_scratch} && "
                             f"chmod 755 {bin_container_path} && "
                             f"printf '%s' '{stdin_escaped}' | {bin_container_path}"],
            network_mode="none", mem_limit=MEM_LIMIT, nano_cpus=1_000_000_000,
            pids_limit=100, read_only=True,
            tmpfs={"/scratch": "size=64m,mode=1777,exec"},
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000",
            volumes={workspace_root: {"bind": "/workspace", "mode": "ro"}},
            working_dir="/scratch",
            remove=False, detach=True, stdout=True, stderr=True,
        )
        try:
            wait = container.wait(timeout=timeout_compile + timeout_run)
            exit_code = wait.get("StatusCode", 1)
            timed_out = False
        except Exception:
            container.kill()
            exit_code, timed_out = 124, True
        try:
            out = container.logs(stdout=True, stderr=False).decode()[:OUTPUT_LIMIT]
            err = container.logs(stdout=False, stderr=True).decode()[:OUTPUT_LIMIT]
        except Exception:
            out, err = "", ""
        container.remove(force=True)

        return {"exit_code": exit_code, "stdout": out, "stderr": err,
                "duration_ms": int((time.time() - t0) * 1000), "timed_out": timed_out,
                "backend": "docker", "startup_error": False,
                "language": "cpp"}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
    finally:
        if container is not None:
            try:
                container.remove(force=True)
            except Exception:
                pass


def docker_available() -> bool:
    try:
        import docker
        docker.from_env().ping()
        return True
    except Exception:
        return False


def run_code_docker(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    import docker
    t0 = time.time()
    container = None
    try:
        client = docker.from_env()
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
                "backend": "docker", "startup_error": False}
    except Exception as e:
        return {"exit_code": 1, "stdout": "", "stderr": str(e)[:2000],
                "duration_ms": int((time.time() - t0) * 1000),
                "timed_out": False, "backend": "docker", "startup_error": True}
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
                "backend": "fallback", "startup_error": False}
    except subprocess.TimeoutExpired:
        return {"exit_code": 124, "stdout": "", "stderr": "timeout",
                "duration_ms": timeout_s * 1000, "timed_out": True,
                "backend": "fallback", "startup_error": False}


def run_code(code: str, timeout_s: int = TIMEOUT_DEFAULT) -> dict:
    if len(code) > 20000:
        return {"exit_code": 1, "stdout": "", "stderr": "code too large",
                "duration_ms": 0, "timed_out": False, "backend": "none",
                "startup_error": False}
    if not docker_available():
        # FAIL CLOSED: never execute untrusted code on the host.
        return {"exit_code": -1, "stdout": "",
                "stderr": "sandbox unavailable: Docker is not available — refusing to run",
                "duration_ms": 0, "timed_out": False, "backend": "unavailable",
                "startup_error": False}
    return run_code_docker(code, timeout_s)


# Back-compat alias for Phase 0 spike imports
run_code_timeout_only = run_code_fallback
