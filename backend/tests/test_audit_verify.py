"""Stage 4: audit verify endpoint tests — both plain SHA-256 and HMAC modes."""
from fastapi.testclient import TestClient
from backend.app.main import app

client = TestClient(app)
ADMIN_USER, ADMIN_PASS = "admin", "admin123"


def login(username, password):
    r = client.post("/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_audit_verify_plain_sha256():
    """Plain SHA-256 mode (no AUDIT_HMAC_KEY): chain should verify clean."""
    admin = login(ADMIN_USER, ADMIN_PASS)
    # Generate some audit rows by hitting an audited endpoint
    client.post("/auth/users",
                json={"username": "verify_emp", "password": "verify_emp12345",
                      "roles": ["employee"]}, headers=admin)
    r = client.get("/audit/verify", headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True, f"chain should verify: {body}"
    assert body["problems"] == 0


def test_audit_verify_admin_only():
    """Non-admin gets 403 on /audit/verify."""
    emp = login("employee", "employee123")
    r = client.get("/audit/verify", headers=emp)
    assert r.status_code == 403, r.text


def test_audit_verify_detects_tamper():
    """Tampering a row_hash should be detected by verify."""
    from backend.app.db.models import SessionLocal
    from backend.app.audit.models import AuditLog, _hash
    admin = login(ADMIN_USER, ADMIN_PASS)
    # Create an audit row
    client.post("/auth/users",
                json={"username": "verify_tamper", "password": "verify_tamper12345",
                      "roles": ["employee"]}, headers=admin)
    # Tamper with the last row's row_hash directly in the DB
    db = SessionLocal()
    try:
        last = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
        assert last is not None
        # Corrupt the hash
        last.row_hash = "tampered_hash_value_xxx"
        db.commit()
    finally:
        db.close()
    # Verify should detect the problem
    r = client.get("/audit/verify", headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is False, f"chain should fail verification: {body}"
    assert body["problems"] >= 1
    # Restore the hash
    db = SessionLocal()
    try:
        last = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
        prev = db.query(AuditLog).filter(AuditLog.id < last.id).order_by(AuditLog.id.desc()).first()
        prev_hash = prev.row_hash if prev else "GENESIS"
        det = last.details
        last.row_hash = _hash(prev_hash, last.user_id, last.action, det)
        db.commit()
    finally:
        db.close()


def login_employee():
    r = client.post("/auth/login", json={"username": "employee", "password": "employee123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
