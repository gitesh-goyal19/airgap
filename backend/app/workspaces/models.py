"""Stage 1: workspaces + feature grants tables. NEW tables only; existing tables untouched."""
from sqlalchemy import Column, String, DateTime
from datetime import datetime, timezone
from ..db.models import Base


class Workspace(Base):
    __tablename__ = "workspaces"
    id = Column(String(32), primary_key=True)  # uuid4 hex; on-disk folder WORKSPACES_ROOT/<id>/
    owner = Column(String(100), nullable=False, index=True)
    name = Column(String(60), nullable=False)  # display name only, NEVER used in paths
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class FeatureGrant(Base):
    """Per-user feature allow list. Admins bypass. Row present = enabled."""
    __tablename__ = "feature_grants"
    username = Column(String(100), primary_key=True)
    feature = Column(String(50), primary_key=True)
