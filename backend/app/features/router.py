"""Feature grants: /features/me + admin-only per-user toggle.

Admins always have every feature; employees only if a feature_grants row exists.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..audit.models import record as audit_record
from ..auth.models import User
from ..auth.security import current_user
from ..db.models import get_db
from ..workspaces.models import FeatureGrant

router = APIRouter()


class FeatureToggleIn(BaseModel):
    code_workspace: bool


def feature_enabled(username: str, feature: str, roles: list[str], db: Session) -> bool:
    if "admin" in roles:
        return True
    return db.query(FeatureGrant).filter(
        FeatureGrant.username == username, FeatureGrant.feature == feature).first() is not None


@router.get("/features/me")
def features_me(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    return {"code_workspace": feature_enabled(user["sub"], "code_workspace",
                                              user.get("roles", []), db)}


@router.put("/features/grants/{username}")
def set_feature_grant(username: str, body: FeatureToggleIn,
                      user: dict = Depends(current_user), db: Session = Depends(get_db)):
    if "admin" not in user.get("roles", []):
        raise HTTPException(403, "admin only")
    if not db.query(User).filter(User.username == username).first():
        raise HTTPException(404, "no such user")
    row = db.query(FeatureGrant).filter(
        FeatureGrant.username == username, FeatureGrant.feature == "code_workspace").first()
    if body.code_workspace and not row:
        db.add(FeatureGrant(username=username, feature="code_workspace"))
    elif not body.code_workspace and row:
        db.delete(row)
    db.commit()
    audit_record(db, user["sub"], "feature_grants_updated",
                 {"username": username, "feature": "code_workspace", "enabled": body.code_workspace})
    return {"username": username, "code_workspace": body.code_workspace}


@router.get("/features/grants")
def list_feature_grants(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    if "admin" not in user.get("roles", []):
        raise HTTPException(403, "admin only")
    rows = db.query(FeatureGrant).filter(FeatureGrant.feature == "code_workspace").all()
    return {"feature": "code_workspace", "usernames": [r.username for r in rows]}
