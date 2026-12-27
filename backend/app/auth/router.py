from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import delete
from ..db.models import get_db
from .models import User, Role, RefreshToken
from .security import verify_pw, hash_pw, make_token, decode_token, \
    hash_token, new_refresh_token, current_user, require_role
from ..audit.models import record
from ..config import settings
from datetime import datetime, timedelta, timezone

router = APIRouter(prefix="/auth")

VALID_ROLES = {"admin", "employee"}
_admin = require_role("admin")


class LoginIn(BaseModel):
    username: str
    password: str


def _set_refresh_cookie(response: Response, token: str | None, secure: bool) -> None:
    if token is None:
        response.set_cookie(
            "refresh_token", "", max_age=0, path="/auth",
            httponly=True, samesite="strict", secure=secure,
        )
        return
    response.set_cookie(
        "refresh_token", token, max_age=settings.REFRESH_ABSOLUTE_HOURS * 3600,
        path="/auth", httponly=True, samesite="strict", secure=secure,
    )


def _audit(db: Session, username: str, action: str, details: dict | None = None) -> None:
    record(db, username, action, details or {})


@router.post("/login")
def login(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    u = db.query(User).filter(User.username == body.username).first()
    if not u or not verify_pw(body.password, u.password_hash):
        _audit(db, body.username, "login_failed", {"username": body.username})
        raise HTTPException(401, "bad credentials")
    roles = [r.name for r in u.roles]
    access = make_token(u.username, roles,
                        ttl_min=settings.ACCESS_TOKEN_SECONDS / 60
                        if settings.ACCESS_TOKEN_SECONDS
                        else settings.ACCESS_TOKEN_MINUTES)
    now = datetime.now(timezone.utc)
    family_id = hash_token(new_refresh_token())[:32]
    expires_at = now + timedelta(hours=settings.REFRESH_ABSOLUTE_HOURS)
    rt = new_refresh_token()
    row = RefreshToken(username=u.username, family_id=family_id,
                       token_hash=hash_token(rt), expires_at=expires_at)
    db.add(row)
    db.commit()
    _audit(db, u.username, "login_success", {"username": u.username})
    _set_refresh_cookie(response, rt, settings.COOKIE_SECURE)
    return {"access_token": access, "token_type": "bearer"}


class RefreshIn(BaseModel):
    pass


@router.post("/refresh")
def refresh(req: Request, response: Response, db: Session = Depends(get_db)):
    if req.headers.get("X-Requested-With") != "XMLHttpRequest":
        raise HTTPException(403, "missing X-Requested-With")
    cookie = req.cookies.get("refresh_token")
    if not cookie:
        raise HTTPException(401, "no refresh cookie")
    token_hash = hash_token(cookie)
    now = datetime.now(timezone.utc).replace(tzinfo=None)  # SQLite returns naive datetimes
    row = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
    username = row.username if row else "unknown"
    if not row or row.revoked or row.expires_at < now:
        # presenting an already-replaced / unknown token revokes the whole family
        if row and row.family_id:
            db.query(RefreshToken).filter(RefreshToken.family_id == row.family_id).update(
                {RefreshToken.revoked: True})
            db.commit()
        _audit(db, username, "refresh_reuse_detected", {"username": username})
        _set_refresh_cookie(response, None, settings.COOKIE_SECURE)
        raise HTTPException(401, "refresh token invalid or revoked")
    # absolute cap: family_started_at + 8h
    cap = row.family_started_at + timedelta(hours=settings.REFRESH_ABSOLUTE_HOURS)
    if now >= cap:
        db.query(RefreshToken).filter(RefreshToken.family_id == row.family_id).update(
            {RefreshToken.revoked: True})
        db.commit()
        _audit(db, username, "refresh_reuse_detected", {"username": username})
        _set_refresh_cookie(response, None, settings.COOKIE_SECURE)
        raise HTTPException(401, "refresh family expired")
    # atomic rotation: UPDATE ... WHERE id=? AND replaced_by IS NULL
    new_rt = new_refresh_token()
    new_hash = hash_token(new_rt)
    new_expires = row.expires_at  # rotation never extends the absolute cap
    result = db.query(RefreshToken).filter(
        RefreshToken.id == row.id,
        RefreshToken.replaced_by.is_(None),
    ).update({
        RefreshToken.revoked: True,
        RefreshToken.replaced_by: new_hash,
    })
    if result == 0:
        # another request already rotated this token; revoke the family
        db.query(RefreshToken).filter(RefreshToken.family_id == row.family_id).update(
            {RefreshToken.revoked: True})
        db.commit()
        _audit(db, username, "refresh_reuse_detected", {"username": username})
        _set_refresh_cookie(response, None, settings.COOKIE_SECURE)
        raise HTTPException(401, "refresh token already rotated")
    # insert the new token row
    db.add(RefreshToken(username=username, family_id=row.family_id,
                        token_hash=new_hash, expires_at=new_expires))
    db.commit()
    roles = [r.name for r in db.query(User).filter(User.username == username).first().roles]
    access = make_token(username, roles,
                        ttl_min=settings.ACCESS_TOKEN_SECONDS / 60
                        if settings.ACCESS_TOKEN_SECONDS
                        else settings.ACCESS_TOKEN_MINUTES)
    _audit(db, username, "refresh", {"username": username})
    _set_refresh_cookie(response, new_rt, settings.COOKIE_SECURE)
    return {"access_token": access, "token_type": "bearer", "username": username}


@router.post("/logout")
def logout(req: Request, response: Response, db: Session = Depends(get_db)):
    cookie = req.cookies.get("refresh_token")
    username = "unknown"
    if cookie:
        token_hash = hash_token(cookie)
        row = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
        if row:
            username = row.username
            if row.family_id:
                db.query(RefreshToken).filter(RefreshToken.family_id == row.family_id).update(
                    {RefreshToken.revoked: True})
                db.commit()
    _audit(db, username, "logout", {"username": username})
    _set_refresh_cookie(response, None, settings.COOKIE_SECURE)
    return {"ok": True}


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
    # revoke all refresh families for this user
    db.query(RefreshToken).filter(RefreshToken.username == username).update(
        {RefreshToken.revoked: True})
    u.roles = []  # clear join rows first (no DB-level cascade) so the name can be reused
    db.delete(u)
    db.commit()
    record(db, user["sub"], "user_deleted", {"username": username})
    return {"deleted": username}
