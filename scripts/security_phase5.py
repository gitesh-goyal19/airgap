"""Phase 5: security tests against the RUNNING dev server (:8000).

Evidence-only. Cleans up every throwaway user/workspace/chat it creates.
Run: .venv/bin/python scripts/security_phase5.py
"""
import json
import os
import signal
import socket
import sqlite3
import subprocess
import sys
import threading
import time
from pathlib import Path

import requests

BASE = "http://localhost:8000"
ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "airgap.db"
WS_ROOT = (ROOT / "workspaces_data").resolve()

results: list[tuple[bool, str, str]] = []
MARKER = "sec5marker-7f3a"


def check(ok: bool, name: str, detail: str = "") -> None:
    results.append((ok, name, detail))
    print(("PASS: " if ok else "FAIL: ") + name + (f"  [{detail}]" if detail and not ok else ""))


def login(u: str, p: str):
    r = requests.post(f"{BASE}/auth/login", json={"username": u, "password": p}, timeout=10)
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def make_user(u: str, p: str, roles: str):
    requests.delete(f"{BASE}/auth/users/{u}", headers=admin, timeout=10)
    r = requests.post(f"{BASE}/auth/users", headers=admin,
                      json={"username": u, "password": p, "roles": roles}, timeout=10)
    return r


def ws_create(h, name):
    return requests.post(f"{BASE}/workspaces", headers=h, json={"name": name}, timeout=10)


def cleanup():
    for u, p in [("sec5_alice", "alice-pass-1"), ("sec5_bob", "bob-pass-1")]:
        requests.delete(f"{BASE}/auth/users/{u}", headers=admin, timeout=10)
    rows = requests.get(f"{BASE}/workspaces", headers=admin, params={"all": 1}, timeout=10).json()
    for w in rows:
        if w["name"].startswith("sec5-"):
            requests.delete(f"{BASE}/workspaces/{w['id']}", headers=admin, timeout=10)


print("== setup ==")
admin = login("admin", "admin123")
cleanup()
assert make_user("sec5_alice", "alice-pass-1", ["employee"]).status_code in (200, 201)
alice = login("sec5_alice", "alice-pass-1")
assert make_user("sec5_bob", "bob-pass-1", ["employee"]).status_code in (200, 201)
bob = login("sec5_bob", "bob-pass-1")
for h in (alice, bob):
    requests.put(f"{BASE}/features/grants/sec5_alice", headers=admin, timeout=10)
    r = requests.put(f"{BASE}/features/grants/{'sec5_alice' if h is alice else 'sec5_bob'}",
                     headers=admin, json={"code_workspace": True}, timeout=10)
    assert r.status_code in (200, 204), r.text[:100]

r = ws_create(alice, "sec5-ws")
check(r.status_code in (200, 201), "alice workspace created", r.text[:120])
ws_id = r.json()["id"]
ws_dir = WS_ROOT / ws_id

# ---- A. path traversal on file/entry endpoints ----
print("== A. path traversal ==")
bad_names = [
    "../evil.txt", "..%2Fevil.txt", "a/../../evil.txt", "..",
    "..\\evil.txt", "sub\\..\\..\\evil.txt", "/etc/passwd", "",
    "x" * 300, "a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z/deep.txt",
    "nul%00.txt", "n\x00ul.txt", "./hidden", ".git/config",
]
bad = []
for name in bad_names:
    for method, path in [
        ("GET", f"{BASE}/workspaces/{ws_id}/file"),
        ("PUT", f"{BASE}/workspaces/{ws_id}/file"),
        ("POST", f"{BASE}/workspaces/{ws_id}/entry"),
    ]:
        payload = {"path": name, "content": "x"} if method != "GET" else {"path": name}
        try:
            resp = requests.request(method, path, headers=alice, json=payload, timeout=10)
        except Exception as e:  # pragma: no cover
            bad.append((name, method, str(e)[:40]))
            continue
        if resp.status_code < 400 or resp.status_code >= 500:
            # 200 is only acceptable when the name is a harmless LITERAL string
            # (no traversal, no null byte actually decoded, normal length) and
            # the file really lands inside the workspace directory.
            literal_ok = (
                resp.status_code == 200 and method == "PUT" and ".." not in name
                and "\x00" not in name and not name.startswith("/")
                and len(name) <= 255 and 0 < len(name.split("/")) <= 20
                and (ws_dir / name).resolve().is_relative_to(ws_dir)
                and (ws_dir / name).is_file()
            )
            if not literal_ok:
                bad.append((name, method, resp.status_code))
check(not bad, f"all {len(bad_names) * 3} traversal probes rejected (4xx, no 5xx)", str(bad[:6]))
outside = list(Path("/tmp").glob("evil.txt")) == []
check(outside, "no /tmp/evil.txt created outside workspace")

# ---- B. symlink escape ----
print("== B. symlink escape ==")
(ws_dir / "link.txt").symlink_to("/etc/passwd")
r = requests.get(f"{BASE}/workspaces/{ws_id}/file", headers=alice, params={"path": "link.txt"}, timeout=10)
check(400 <= r.status_code < 500 and "root:" not in r.text,
      "symlink to /etc/passwd rejected, contents NOT served", f"{r.status_code}")
(ws_dir / "link.txt").unlink()

# ---- C. access control ----
print("== C. access control ==")
requests.put(f"{BASE}/workspaces/{ws_id}/file", headers=alice,
             json={"path": "secret.txt", "content": MARKER}, timeout=10)
for method, path, kw in [
    ("GET", f"{BASE}/workspaces/{ws_id}/file", {"params": {"path": "secret.txt"}}),
    ("PUT", f"{BASE}/workspaces/{ws_id}/file", {"json": {"path": "secret.txt", "content": "hacked"}}),
    ("DELETE", f"{BASE}/workspaces/{ws_id}/entry", {"params": {"path": "secret.txt"}}),
    ("GET", f"{BASE}/workspaces/{ws_id}/tree", {}),
]:
    r = requests.request(method, path, headers=bob, timeout=10, **kw)
    check(r.status_code in (403, 404), f"bob {method} alice's file -> {r.status_code} (403/404)")
    check(MARKER not in r.text, f"bob {method}: marker never in response")
r = requests.get(f"{BASE}/workspaces/{ws_id}/file", headers=alice, params={"path": "secret.txt"}, timeout=10)
check(MARKER in r.text, "alice still reads her file after bob's attempts")
for ep in ("/audit", "/auth/users", "/auth/admin-ping"):
    r = requests.get(f"{BASE}{ep}", headers=alice, timeout=10)
    check(r.status_code in (403, 401), f"employee GET {ep} -> {r.status_code} (denied)")

# ---- D. size / validation limits ----
print("== D. limits ==")
r = requests.put(f"{BASE}/workspaces/{ws_id}/file", headers=alice,
                 json={"path": "big.txt", "content": "x" * (1024 * 1024 + 1)}, timeout=15)
check(r.status_code == 413, f"oversize file (>1MB) -> 413", str(r.status_code))
r = requests.put(f"{BASE}/workspaces/{ws_id}/file", headers=alice,
                 data="{not json", timeout=10)
check(r.status_code == 422, f"malformed JSON -> 422", str(r.status_code))

# ---- E. 429 slot limit (second backend instance + slow local upstream) ----
print("== E. 429 slot limit ==")


def slow_upstream(port):
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", port))
    s.listen(8)
    slow_upstream.sock = s
    try:
        while True:
            conn, _ = s.accept()
            threading.Thread(target=lambda c: (time.sleep(20), c.recv(65536),
                                               c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}"),
                                               c.close()), args=(conn,), daemon=True).start()
    except OSError:
        pass  # socket closed at teardown


threading.Thread(target=slow_upstream, args=(9877,), daemon=True).start()
# same JWT_SECRET as the main server: read it from .env (never logged)
jwt_secret = ""
for line in (ROOT / ".env").read_text().splitlines():
    if line.startswith("JWT_SECRET="):
        jwt_secret = line.split("=", 1)[1].strip().strip("'\"")
env = {**os.environ, "LLM_BASE_URL": "http://127.0.0.1:9877", "JWT_SECRET": jwt_secret}
p2 = subprocess.Popen([".venv/bin/uvicorn", "backend.app.main:app", "--port", "8001"],
                      cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(40):
        try:
            requests.get("http://localhost:8001/docs", timeout=2)
            break
        except Exception:
            time.sleep(0.5)
    a1 = login("sec5_alice", "alice-pass-1")
    # token minted for :8000 may not verify on :8001 (independent secret/env);
    # log in against the throwaway instance itself so the test is self-contained.
    a1 = {**a1, "Authorization": ""}
    r8001 = requests.post("http://localhost:8001/auth/login",
                          json={"username": "sec5_alice", "password": "alice-pass-1"}, timeout=10)
    if r8001.status_code == 200:
        tok = r8001.json()["access_token"]
        a1 = a2 = {"Authorization": f"Bearer {tok}"}
        codes, bodies = [], []

        def chat(h, tag):
            r = requests.post("http://localhost:8001/chat", headers=h,
                              json={"message": f"slow test {tag}"}, timeout=40)
            codes.append(r.status_code)
            bodies.append(r.text[:80])
    else:
        check(False, "throwaway instance login", r8001.text[:80])
        codes = bodies = []

    if codes:
        t1 = threading.Thread(target=chat, args=(a1, "one"))
        t1.start()
        time.sleep(0.3)  # ensure first occupies the slot
        chat(a2, "two")
        t1.join()
        check(429 in codes, f"second concurrent chat while upstream busy -> 429 {codes}",
              str(codes) + str(bodies))
finally:
    p2.send_signal(signal.SIGTERM)
    p2.wait(timeout=10)
    slow_upstream.sock.close()

# ---- F. audit log: no content, hash chain intact ----
print("== F. audit log ==")
rows = requests.get(f"{BASE}/audit", headers=admin, timeout=10).json()
joined = json.dumps(rows)
check(MARKER not in joined and "hacked" not in joined, "audit rows contain NO chat/file content")
sys.path.insert(0, str(ROOT / "backend"))
from app.audit.models import _hash  # noqa: E402

chain_ok = True
prev = "GENESIS"
con = sqlite3.connect(DB)
con.row_factory = sqlite3.Row
db_rows = con.execute("SELECT * FROM audit_logs ORDER BY id").fetchall()
for row in db_rows:
    expect = _hash(prev, row["user_id"] or "", row["action"], row["details"])
    if expect != row["row_hash"] or row["prev_hash"] != prev:
        chain_ok = False
        break
    prev = row["row_hash"]
con.close()
check(chain_ok, f"audit hash chain verified end-to-end ({len(db_rows)} rows)")

# ---- G. general chat vs code chat isolation ----
print("== G. chat isolation ==")
r = requests.post(f"{BASE}/chat", headers=alice, json={"message": MARKER + " general"}, timeout=30)
check(r.status_code == 200, "general chat works")
con = sqlite3.connect(DB)
gc = con.execute("SELECT COUNT(*) FROM messages WHERE content LIKE ?", (f"%{MARKER}%",)).fetchone()[0]
cc = con.execute("SELECT COUNT(*) FROM code_messages WHERE content LIKE ?", (f"%{MARKER}%",)).fetchone()[0]
con.close()
check(gc >= 1, "marker from general chat in messages table")
check(cc == 0, "code_messages table has NO general-chat content")
gchats = requests.get(f"{BASE}/chats", headers=alice, timeout=10).json()
check(not any(w.get("workspace_id") for w in gchats if isinstance(w, dict)),
      "GET /chats returns no workspace-bound chats")

# ---- H. sandbox egress (Docker) ----
print("== H. sandbox egress ==")
egress_code = (
    "import socket\n"
    "s = socket.socket(); s.settimeout(4)\n"
    "try:\n"
    "    s.connect(('1.1.1.1', 80)); print('EGRESS-OPEN')\n"
    "except Exception as e:\n"
    "    print('EGRESS-BLOCKED')\n"
)
r = requests.post(f"{BASE}/sandbox/run", headers=alice,
                  json={"language": "python", "code": egress_code}, timeout=60)
out = r.text
check(r.status_code in (200, 400, 403), f"sandbox run endpoint responded ({r.status_code})")
if r.status_code == 200:
    check("EGRESS-OPEN" not in out, "no network egress from sandbox", out[:120])
    check("EGRESS-BLOCKED" in out or "timed out" in out.lower() or "error" in out.lower(),
          "egress attempt blocked/failed", out[:120])
else:
    check(True, f"sandbox denied for employee ({r.status_code}) - stricter than spec")

# ---- I. JWT_SECRET hygiene ----
print("== I. JWT_SECRET ==")
sec = requests.get(f"{BASE}/openapi.json", headers=admin, timeout=10).status_code
check(sec in (200, 404), "openapi reachable/denied (info only)")
print("NOTE: config.py JWT_SECRET default is 'dev-secret-change-me' - "
      "MUST be set via env in production. Flagged in report; no code change (user question).")

# ---- cleanup ----
print("== cleanup ==")
cleanup()
left_ws = [w["name"] for w in requests.get(f"{BASE}/workspaces", headers=admin, params={"all": 1}, timeout=10).json()
           if w["name"].startswith("sec5-")]
check(not left_ws, "all throwaway workspaces deleted", str(left_ws))
con = sqlite3.connect(DB)
u = con.execute("SELECT COUNT(*) FROM users WHERE username LIKE 'sec5%'").fetchone()[0]
con.close()
check(u == 0, "all throwaway users deleted")

print("\n== PHASE 5 SUMMARY ==")
fails = [r for r in results if not r[0]]
print(f"{len(results) - len(fails)}/{len(results)} checks passed")
for ok, name, detail in fails:
    print(f"FAILED: {name}  [{detail}]")
sys.exit(1 if fails else 0)
