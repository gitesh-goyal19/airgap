"""Phase 3: append-only audit log + hash chain (prev_hash)."""
from sqlalchemy import Column, Integer, String, Text, DateTime
from datetime import datetime, timezone
from sqlalchemy.orm import Session
import hashlib, json
from ..db.models import Base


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
    return hashlib.sha256(f"{prev}|{user}|{action}|{details}".encode()).hexdigest()


def record(db: Session, user: str | None, action: str, details: dict | None = None):
    last = db.query(AuditLog).order_by(AuditLog.id.desc()).first()
    prev = last.row_hash if last else "GENESIS"
    det = json.dumps(details or {})
    db.add(AuditLog(user_id=user, action=action, details=det,
                    prev_hash=prev, row_hash=_hash(prev, user or "", action, det)))
    db.commit()
