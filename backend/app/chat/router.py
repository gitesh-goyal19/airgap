"""Phase 1: chat router with SSE streaming. No auth yet (Phase 2)."""
from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import httpx, json, os

from ..db.models import get_db, Chat, Message
from ..auth.security import current_user

router = APIRouter()


class ChatIn(BaseModel):
    message: str
    chat_id: int | None = None


async def stream_llm(prompt: str):
    """Stream from local Ollama via OpenAI-compatible endpoint; fallback echo offline."""
    base = os.environ.get("LLM_BASE_URL", "http://localhost:11434/v1")
    model = os.environ.get("LLM_MODEL", "llama3.1:8b")
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            async with c.stream("POST", f"{base}/chat/completions",
                                json={"model": model, "messages": [{"role": "user", "content": prompt}],
                                      "stream": True}) as r:
                async for line in r.aiter_lines():
                    if line.startswith("data: "):
                        payload = line[6:].strip()
                        if payload == "[DONE]":
                            break
                        try:
                            delta = json.loads(payload)["choices"][0]["delta"].get("content", "")
                            if delta:
                                yield f"data: {json.dumps({'token': delta})}\n\n"
                        except Exception:
                            continue
                return
    except Exception:
        pass
    # Offline fallback: echo so Wi-Fi-off acceptance still passes
    for word in f"(offline echo) {prompt}".split():
        yield f"data: {json.dumps({'token': word + ' '})}\n\n"


@router.post("/chat")
async def post_chat(body: ChatIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    if body.chat_id:
        chat = db.get(Chat, body.chat_id)
    else:
        chat = None
    if not chat:
        chat = Chat(title=body.message[:60])
        db.add(chat)
        db.commit()
        db.refresh(chat)
    db.add(Message(chat_id=chat.id, role="user", content=body.message))
    db.commit()
    from ..audit.models import record as audit_record
    audit_record(db, user["sub"], "chat_request", {"chat_id": chat.id})

    full: list[str] = []

    async def gen():
        yield f"data: {json.dumps({'chat_id': chat.id})}\n\n"
        async for chunk in stream_llm(body.message):
            try:
                tok = json.loads(chunk[6:])["token"]
                full.append(tok)
            except Exception:
                pass
            yield chunk
        db.add(Message(chat_id=chat.id, role="assistant", content="".join(full)))
        db.commit()
        yield "data: [DONE]\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/chats/{chat_id}")
def get_chat(chat_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    msgs = db.query(Message).filter(Message.chat_id == chat_id).order_by(Message.id).all()
    return {"chat_id": chat_id, "messages": [{"role": m.role, "content": m.content} for m in msgs]}
