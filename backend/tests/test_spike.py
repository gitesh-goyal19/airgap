"""Phase 0 spike tests. Run: python3 -m pytest backend/tests/test_spike.py -v
Docker tests skip gracefully when Docker is absent (documents blocker).
"""
from backend.app.sandbox.run_code import docker_available, run_code_fallback

def test_timeout_kills_runaway():
    r = run_code_fallback("while True: pass", timeout_s=2)
    assert r["timed_out"] is True and r["exit_code"] == 124

def test_normal_exec():
    r = run_code_fallback("print(40+2)")
    assert r["exit_code"] == 0 and "42" in r["stdout"]

def test_docker_egress_blocked():
    import pytest
    if not docker_available():
        pytest.skip("Docker daemon unavailable — egress test BLOCKED (see DECISIONS.md)")
    from backend.app.sandbox.run_code import run_code_docker
    r = run_code_docker("import urllib.request; print(urllib.request.urlopen('http://8.8.8.8', timeout=5).status)")
    # Strict: the non-zero exit must be a RUNTIME network failure (not a container
    # that never started) and must carry the actual unreachable error.
    assert r["backend"] == "docker" and r["startup_error"] is False, f"container failed to start: {r}"
    assert r["exit_code"] != 0
    blob = (r["stdout"] or "") + (r["stderr"] or "")
    assert "Network is unreachable" in blob, f"expected network-unreachable failure, got: {r}"
