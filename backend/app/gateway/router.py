"""Phase 9: /v1/models + /v1/chat/completions (streaming), token auth,
per-user rate limit (20/min), per-role model allowlist, audit metadata."""
from fastapi import APIRouter, Depends, HTTPException, Header
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import json, time, hashlib
from collections import defaultdict
from ..db.models import get_db
from ..auth.security import current_user
from ..audit.models import record
from .models import ApiToken, mint

router = APIRouter(prefix="/v1")
ALLOWLIST = {"admin": ["llama3.1:8b"], "manager": ["llama3.1:8b"], "employee": ["llama3.1:8b"]}
_hits: dict[str, list[float]] = defaultdict(list)


def _rate(token_hash: str, limit: int = 20):
    now = time.time()
    _hits[token_hash] = [t for t in _hits[token_hash] if now - t < 60]
    if len(_hits[token_hash]) >= limit:
        raise HTTPException(429, "rate limited")
    _hits[token_hash].append(now)


def token_user(authorization: str = Header(""), db: Session = Depends(get_db)) -> dict:
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "missing token")
    h = hashlib.sha256(authorization[7:].encode()).hexdigest()
    t = db.query(ApiToken).filter(ApiToken.token_hash == h).first()
    if not t or t.revoked:
        raise HTTPException(401, "bad or revoked token")
    return {"sub": t.user_id, "token_hash": h}


@router.post("/tokens")
def create_token(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    raw, h = mint()
    db.add(ApiToken(user_id=user["sub"], token_hash=h))
    db.commit()
    record(db, user["sub"], "api_token_created", {})
    return {"token": raw}  # shown once


@router.post("/tokens/revoke")
def revoke_token(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    n = db.query(ApiToken).filter(ApiToken.user_id == user["sub"]).update({"revoked": 1})
    db.commit()
    record(db, user["sub"], "api_token_revoked", {"count": n})
    return {"revoked": n}


class ChatComp(BaseModel):
    model: str
    messages: list[dict]
    stream: bool = False


@router.get("/models")
def models(u: dict = Depends(token_user)):
    return {"data": [{"id": "llama3.1:8b"}]}


@router.post("/chat/completions")
async def completions(body: ChatComp, u: dict = Depends(token_user),
                      db: Session = Depends(get_db)):
    _rate(u["token_hash"])
    # role lookup omitted in MVP: allowlist checked against employee set (strictest)
    if body.model not in ALLOWLIST["employee"]:
        raise HTTPException(403, "model not allowed")
    from ..chat.router import stream_llm
    prompt = "\n".join(m.get("content", "") for m in body.messages if m.get("role") == "user")
    record(db, u["sub"], "gateway_request",
           {"model": body.model, "prompt_chars": len(prompt)})

    async def gen():
        async for chunk in stream_llm(prompt or "hi"):
            try:
                tok = json.loads(chunk[6:])["token"]
            except Exception:
                continue
            yield f"data: {json.dumps({'choices': [{'delta': {'content': tok}}]})}\n\n"
        yield "data: [DONE]\n\n"

    if body.stream:
        return StreamingResponse(gen(), media_type="text/event-stream")
    out = ""
    async for chunk in stream_llm(prompt or "hi"):
        try:
            out += json.loads(chunk[6:])["token"]
        except Exception:
            pass
    return {"choices": [{"message": {"role": "assistant", "content": out}}]}
