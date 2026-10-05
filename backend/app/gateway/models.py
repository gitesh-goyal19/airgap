"""Phase 9: developer gateway — OpenAI-compatible API, hashed tokens, rate limits."""
from sqlalchemy import Column, Integer, String, DateTime
from datetime import datetime, timezone
from ..db.models import Base
import hashlib, secrets


class ApiToken(Base):
    __tablename__ = "api_tokens"
    id = Column(Integer, primary_key=True)
    user_id = Column(String(100), nullable=False)
    token_hash = Column(String(64), unique=True, nullable=False)
    revoked = Column(Integer, default=0)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


def mint() -> tuple[str, str]:
    raw = "ag-" + secrets.token_urlsafe(32)
    return raw, hashlib.sha256(raw.encode()).hexdigest()
