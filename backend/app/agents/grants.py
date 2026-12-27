"""Per-user agent grants: explicit allow lists overriding role defaults."""
from sqlalchemy.orm import Session
from ..tools.registry import AGENTS
from .models import AgentGrant


def role_default_agents(roles: list[str]) -> list[str]:
    have = set(roles or [])
    return [aid for aid, a in AGENTS.items() if have & set(a["roles"])]


def effective_agents(username: str, roles: list[str], db: Session) -> list[str]:
    """Agents `username` may use. Explicit grant rows replace role defaults."""
    rows = db.query(AgentGrant).filter(AgentGrant.username == username).all()
    if rows:
        return [r.agent_id for r in rows if r.agent_id in AGENTS]
    return role_default_agents(roles)


def grants_explicit(username: str, db: Session) -> bool:
    return db.query(AgentGrant).filter(AgentGrant.username == username).first() is not None
