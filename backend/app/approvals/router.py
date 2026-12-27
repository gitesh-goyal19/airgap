"""Phase 6: approval queue + decide endpoints. Admin only, never self."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from datetime import datetime, timezone
import json
from ..db.models import get_db
from ..auth.security import require_role
from ..audit.models import record
from ..agents.models import Run, ToolCall
from ..tools.registry import TOOLS
from .models import Approval

router = APIRouter()
_admin = require_role("admin")


@router.get("/approvals")
def pending(status: str = "pending", user: dict = Depends(_admin), db: Session = Depends(get_db)):
    """List approvals. `status` = pending (default) | approved | rejected | decided | all."""
    q = db.query(Approval).order_by(Approval.id)
    if status == "pending":
        q = q.filter(Approval.status == "pending")
    elif status in ("approved", "rejected"):
        q = q.filter(Approval.status == status)
    elif status == "decided":
        q = q.filter(Approval.status != "pending")
    elif status != "all":
        raise HTTPException(400, "status must be pending|approved|rejected|decided|all")
    return [{"id": r.id, "run_id": r.run_id, "tool": r.tool, "args": r.args,
             "requester": r.requester, "status": r.status,
             "decider": r.decider,
             "decided_at": r.decided_at.isoformat() if r.decided_at else None,
             "created_at": r.created_at.isoformat() if r.created_at else None}
            for r in q.all()]


def _decide(approval_id: int, verdict: str, user: dict, db: Session):
    a = db.get(Approval, approval_id)
    if not a or a.status != "pending":
        raise HTTPException(404, "no pending approval")
    if user["sub"] == a.requester:
        raise HTTPException(403, "requester cannot decide own request")
    a.status = verdict
    a.decider = user["sub"]
    a.decided_at = datetime.now(timezone.utc)
    run = db.get(Run, a.run_id)
    if verdict == "approved":
        try:
            result = TOOLS[a.tool]["fn"](**json.loads(a.args))
        except Exception as e:
            result = {"error": str(e)}
        db.add(ToolCall(run_id=run.id, tool=a.tool, args=a.args,
                        result=json.dumps(result, default=str)[:4000]))
        run.status = "completed"
        record(db, user["sub"], "approval_decision",
               {"approval_id": a.id, "verdict": "approved", "run_id": run.id})
        return {"status": "approved", "result": result}
    run.status = "rejected"
    record(db, user["sub"], "approval_decision",
           {"approval_id": a.id, "verdict": "rejected", "run_id": run.id})
    return {"status": "rejected"}


@router.post("/approvals/{approval_id}/approve")
def approve(approval_id: int, user: dict = Depends(_admin), db: Session = Depends(get_db)):
    return _decide(approval_id, "approved", user, db)


@router.post("/approvals/{approval_id}/reject")
def reject(approval_id: int, user: dict = Depends(_admin), db: Session = Depends(get_db)):
    return _decide(approval_id, "rejected", user, db)


@router.delete("/approvals/{approval_id}")
def delete_one(approval_id: int, user: dict = Depends(_admin), db: Session = Depends(get_db)):
    """Delete a single *decided* approval from history. Pending rows are
    protected — approve/reject them first."""
    a = db.get(Approval, approval_id)
    if not a:
        raise HTTPException(404, "no such approval")
    if a.status == "pending":
        raise HTTPException(400, "pending approvals cannot be deleted — decide first")
    db.delete(a)
    db.commit()
    record(db, user["sub"], "approval_deleted",
           {"approval_id": approval_id, "status": a.status})
    return {"deleted": approval_id}


@router.post("/approvals/clear-history")
def clear_history(user: dict = Depends(_admin), db: Session = Depends(get_db)):
    """Delete all decided (approved/rejected) approvals. Pending queue untouched."""
    rows = db.query(Approval).filter(Approval.status != "pending").all()
    n = len(rows)
    for r in rows:
        db.delete(r)
    db.commit()
    record(db, user["sub"], "approval_history_cleared", {"cleared": n})
    return {"cleared": n}
