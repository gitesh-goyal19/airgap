from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db.models import get_db
from .models import User, Role
from .security import verify_pw, hash_pw, make_token, require_role

router = APIRouter(prefix="/auth")

VALID_ROLES = {"admin", "employee"}
_admin = require_role("admin")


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


class UserIn(BaseModel):
    username: str
    password: str
    roles: list[str] = ["employee"]


@router.get("/users")
def list_users(user: dict = Depends(_admin), db: Session = Depends(get_db)):
    return [{"username": u.username, "roles": [r.name for r in u.roles]}
            for u in db.query(User).order_by(User.username).all()]


@router.post("/users")
def create_user(body: UserIn, user: dict = Depends(_admin), db: Session = Depends(get_db)):
    if not body.username or not body.password or len(body.password) < 4:
        raise HTTPException(400, "username and password (min 4 chars) required")
    if not set(body.roles) <= VALID_ROLES:
        raise HTTPException(400, f"roles must be within {sorted(VALID_ROLES)}")
    if db.query(User).filter(User.username == body.username).first():
        raise HTTPException(409, "username taken")
    u = User(username=body.username, password_hash=hash_pw(body.password))
    u.roles = [db.query(Role).get(r) for r in body.roles]
    db.add(u)
    db.commit()
    record(db, user["sub"], "user_created",
           {"username": body.username, "roles": body.roles})
    return {"username": body.username, "roles": body.roles}


@router.delete("/users/{username}")
def delete_user(username: str, user: dict = Depends(_admin), db: Session = Depends(get_db)):
    if username == user["sub"]:
        raise HTTPException(400, "cannot delete yourself")
    u = db.query(User).filter(User.username == username).first()
    if not u:
        raise HTTPException(404, "no such user")
    db.delete(u)
    db.commit()
    record(db, user["sub"], "user_deleted", {"username": username})
    return {"deleted": username}
