"""Phase 5: runs + tool_calls tables."""
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from datetime import datetime, timezone
from ..db.models import Base


class Run(Base):
    __tablename__ = "runs"
    id = Column(Integer, primary_key=True)
    agent_id = Column(String(50), nullable=False)
    user_id = Column(String(100), nullable=True)
    status = Column(String(30), default="running")  # running/completed/failed
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class ToolCall(Base):
    __tablename__ = "tool_calls"
    id = Column(Integer, primary_key=True)
    run_id = Column(Integer, ForeignKey("runs.id"), nullable=False)
    tool = Column(String(100), nullable=False)
    args = Column(Text, default="{}")
    result = Column(Text, default="{}")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class AgentGrant(Base):
    """Explicit per-user agent allow list (admin-managed).

    No rows for a user -> role defaults from the tool registry apply.
    Any rows -> the user's agents are exactly these (replaces defaults).
    """
    __tablename__ = "agent_grants"
    username = Column(String(100), primary_key=True)
    agent_id = Column(String(50), primary_key=True)
