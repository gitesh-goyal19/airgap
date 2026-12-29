"""Phase 3: append-only audit log + hash chain (prev_hash)."""
from sqlalchemy import Column, Integer, String, Text, DateTime
from sqlalchemy import text
from sqlalchemy.orm import Session
from datetime import datetime, timezone
import hashlib, json, hmac
from ..db.models import Base
from ..config import settings


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True)
    time = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    user_id = Column(String(100), nullable=True)
    action = Column(String(100), nullable=False)
    details = Column(Text, default="{}")
    prev_hash = Column(String(64), default="")
    row_hash = Column(String(64), default="")


def _hash(prev: str, user: str | None, action: str, details: str) -> str:
    """Compute row hash. If AUDIT_HMAC_KEY is set, use HMAC-SHA256; otherwise plain SHA-256."""
    payload = f"{prev}|{user}|{action}|{details}".encode()
    key = settings.AUDIT_HMAC_KEY
    if key:
        return hmac.new(key.encode(), payload, hashlib.sha256).hexdigest()
    return hashlib.sha256(payload).hexdigest()


def record(db: Session, user: str | None, action: str, details: dict | None = None):
    # Commit the caller's pending changes first, leaving the connection clean.
    db.commit()
    try:
        # Serialize writers so two concurrent record() calls cannot read the same
        # last row_hash and fork the chain. Lock is inside try so rollback covers
        # a failed lock acquisition.
        dialect = db.get_bind().dialect.name
        if dialect == "sqlite":
            db.execute(text("BEGIN IMMEDIATE"))
        else:
            # Postgres branch — not run in this environment (no Postgres available).
            db.execute(text("SELECT pg_advisory_xact_lock(424242)"))
        last = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
        prev = last.row_hash if last else "GENESIS"
        det = json.dumps(details or {})
        db.add(AuditLog(user_id=user, action=action, details=det,
                        prev_hash=prev, row_hash=_hash(prev, user or "", action, det)))
        db.commit()
    except Exception:
        db.rollback()
        raise
