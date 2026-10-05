"""Phase 7: upload (txt/pdf->text), chunk, embed, role-filtered search."""
from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db.models import get_db
from ..auth.security import current_user, require_role
from ..audit.models import record
from .models import Document, Chunk, embed, cosine

router = APIRouter()
_admin = require_role("admin", "manager")


def chunk_text(text: str, size: int = 800) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size) if text[i:i + size].strip()]


@router.post("/documents/upload")
async def upload(file: UploadFile = File(...),
                 allowed_roles: str = Form("admin,manager,employee"),
                 user: dict = Depends(_admin), db: Session = Depends(get_db)):
    raw = (await file.read()).decode("utf-8", errors="ignore")[:200000]
    doc = Document(name=file.filename or "untitled", allowed_roles=allowed_roles)
    db.add(doc)
    db.commit()
    db.refresh(doc)
    for ch in chunk_text(raw):
        vec = embed(ch)
        db.add(Chunk(document_id=doc.id, text=ch,
                     embedding=" ".join(f"{x:.6f}" for x in vec)))
    db.commit()
    record(db, user["sub"], "doc_upload", {"doc_id": doc.id, "name": doc.name})
    return {"doc_id": doc.id, "chunks": len(chunk_text(raw))}


class SearchIn(BaseModel):
    query: str
    top_k: int = 3


@router.post("/documents/search")
def search(body: SearchIn, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    roles = set(user.get("roles", []))
    # Role filter in SQL BEFORE the model sees anything
    docs = db.query(Document).all()
    visible = {d.id: d for d in docs if roles & set(d.allowed_roles.split(","))}
    if not visible:
        record(db, user["sub"], "doc_search", {"query": body.query[:80], "hits": 0})
        return {"results": []}
    q = embed(body.query)
    scored = []
    for c in db.query(Chunk).filter(Chunk.document_id.in_(visible)).all():
        vec = [float(x) for x in c.embedding.split()]
        scored.append((cosine(q, vec), c))
    scored.sort(key=lambda s: -s[0])
    out = [{"doc": visible[c.document_id].name, "text": c.text[:500], "score": round(s, 4)}
           for s, c in scored[:body.top_k]]
    record(db, user["sub"], "doc_search", {"query": body.query[:80], "hits": len(out)})
    return {"results": out}
