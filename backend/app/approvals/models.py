"""Phase 6: approvals for high-risk tools."""
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from datetime import datetime, timezone
from ..db.models import Base


class Approval(Base):
    __tablename__ = "approvals"
    id = Column(Integer, primary_key=True)
    run_id = Column(Integer, ForeignKey("runs.id"), nullable=False)
    tool = Column(String(100), nullable=False)
    args = Column(Text, default="{}")
    requester = Column(String(100), nullable=False)
    status = Column(String(20), default="pending")  # pending/approved/rejected
    decider = Column(String(100), nullable=True)
    decided_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
