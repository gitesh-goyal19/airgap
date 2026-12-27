"""Phase 2: password hashing (bcrypt), JWT issue/verify, role dependencies."""
from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import hashlib, jwt, os, secrets
import bcrypt
SECRET = os.environ.get("JWT_SECRET", "dev-secret-change-me")


def hash_pw(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def verify_pw(pw: str, h: str) -> bool:
    return bcrypt.checkpw(pw.encode(), h.encode())
ALGO = "HS256"
TTL_MIN = 30
_bearer = HTTPBearer(auto_error=False)


def hash_token(tok: str) -> str:
    return hashlib.sha256(tok.encode()).hexdigest()


def make_token(username: str, roles: list[str], ttl_min: int = TTL_MIN) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": username, "roles": roles, "typ": "access",
                       "iat": now, "exp": now + timedelta(minutes=ttl_min)},
                      SECRET, algorithm=ALGO)


def decode_token(tok: str) -> dict:
    try:
        return jwt.decode(tok, SECRET, algorithms=[ALGO])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "token expired")
    except Exception:
        raise HTTPException(401, "invalid token")


def current_user(creds: HTTPAuthorizationCredentials = Depends(_bearer)) -> dict:
    if not creds:
        raise HTTPException(401, "missing token")
    payload = decode_token(creds.credentials)
    if payload.get("typ") != "access":
        raise HTTPException(401, "not an access token")
    return payload


def require_role(*allowed: str):
    def check(user: dict = Depends(current_user)) -> dict:
        if not set(user.get("roles", [])) & set(allowed):
            raise HTTPException(403, "forbidden")
        return user
    return check


def new_refresh_token() -> str:
    return secrets.token_urlsafe(32)
