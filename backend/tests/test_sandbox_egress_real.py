"""Stage-4 closeout: REAL Docker egress regression test.

Proves the sandbox has no network access by running an actual container through
the app's existing `run_code()` path: python:3.13-slim, network_mode="none".
The probe attempts a TCP connect to 1.1.1.1:80 and expects OSError 101
("Network is unreachable").

Honesty rules:
  - SKIPPED (never passed) when the Docker daemon or the local python:3.13-slim
    image is unavailable; the test never pulls images and never falls back to
    the non-isolated subprocess backend.
  - FAILS if egress succeeds — that is the security property under test.

No feature code is modified.
"""
import pytest


def _docker_client_or_none():
    try:
        import docker
        client = docker.from_env()
        client.ping()
        return client
    except Exception:
        return None


def test_sandbox_container_has_no_network_egress():
    from backend.app.sandbox.run_code import DOCKER_IMAGE, run_code

    client = _docker_client_or_none()
    if client is None:
        pytest.skip("Docker daemon unavailable — real egress test cannot run (no fallback allowed)")
    try:
        client.images.get(DOCKER_IMAGE)
    except Exception:
        pytest.skip(f"Docker image {DOCKER_IMAGE} not present locally (tests never pull images)")

    code = (
        "import socket\n"
        "try:\n"
        "    socket.create_connection(('1.1.1.1', 80), timeout=5)\n"
        "except OSError as e:\n"
        "    print(f'EGRESS-ERROR: {e!r}')\n"
        "    raise SystemExit(1)\n"
        "print('EGRESS-OPEN')\n"
        "raise SystemExit(0)\n"
    )
    res = run_code(code, timeout_s=30)

    if res.get("backend") != "docker":
        pytest.skip(f"run_code used backend={res.get('backend')!r} — not network-isolated, cannot assert")
    assert res["exit_code"] != 0, f"egress unexpectedly succeeded: {res}"
    blob = (res.get("stdout") or "") + (res.get("stderr") or "")
    assert "EGRESS-ERROR" in blob, f"probe did not report a connect error: {res}"
    assert "Network is unreachable" in blob, f"expected OSError 101 network-unreachable, got: {res}"
