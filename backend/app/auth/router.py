from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db.models import get_db
from .models import User
from .security import verify_pw, make_token, require_role

router = APIRouter(prefix="/auth")


class LoginIn(BaseModel):
    username: str
    password: str


from ..audit.models import record


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.query(User).filter(User.username == body.username).first()
    if not u or not verify_pw(body.password, u.password_hash):
        record(db, body.username, "login_failed", {"username": body.username})
        raise HTTPException(401, "bad credentials")
    record(db, u.username, "login_success", {"username": u.username})
    return {"access_token": make_token(u.username, [r.name for r in u.roles]),
            "token_type": "bearer"}


@router.get("/admin-ping")
def admin_ping(user: dict = Depends(require_role("admin"))):
    return {"ok": True, "user": user["sub"]}
