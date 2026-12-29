from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session
import csv, io
from ..db.models import get_db
from ..auth.security import require_role
from .models import AuditLog
from .verify import verify_chain

router = APIRouter()


@router.get("/audit")
def list_audit(user: dict = Depends(require_role("admin")),
               db: Session = Depends(get_db),
               action: str | None = None, user_id: str | None = None,
               limit: int = Query(100, le=1000)):
    q = db.query(AuditLog).order_by(AuditLog.id.desc())
    if action:
        q = q.filter(AuditLog.action == action)
    if user_id:
        q = q.filter(AuditLog.user_id == user_id)
    rows = q.limit(limit).all()
    return [{"id": r.id, "time": str(r.time), "user_id": r.user_id,
             "action": r.action, "details": r.details,
             "prev_hash": r.prev_hash, "row_hash": r.row_hash} for r in rows]


@router.get("/audit/verify")
def verify_audit(user: dict = Depends(require_role("admin")),
                 db: Session = Depends(get_db)):
    """Recompute every audit row hash and verify the chain.
    Returns ok plus problem ids and reasons — never row contents."""
    rows = db.query(AuditLog).order_by(AuditLog.id.asc()).all()
    problems = verify_chain(rows)
    return {
        "ok": len(problems) == 0,
        "problems": len(problems),
        "details": [{"row_id": pid, "reason": reason}
                    for pid, reason in problems[:50]],
    }


@router.get("/audit/export", response_class=PlainTextResponse)
def export_audit(user: dict = Depends(require_role("admin")),
                 db: Session = Depends(get_db)):
    rows = db.query(AuditLog).order_by(AuditLog.id).all()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "time", "user_id", "action", "details", "prev_hash",
                "row_hash", "chain_verified"])
    problems = dict(verify_chain(rows))
    for r in rows:
        w.writerow([r.id, r.time, r.user_id, r.action, r.details,
                    r.prev_hash, r.row_hash,
                    "ok" if r.id not in problems else f"problem: {problems[r.id]}"])
    return buf.getvalue()
