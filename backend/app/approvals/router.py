"""Phase 6: approval queue + decide endpoints. Manager/admin only, never self."""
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
_manager = require_role("manager", "admin")


@router.get("/approvals")
def pending(user: dict = Depends(_manager), db: Session = Depends(get_db)):
    rows = db.query(Approval).filter(Approval.status == "pending").order_by(Approval.id).all()
    return [{"id": r.id, "run_id": r.run_id, "tool": r.tool, "args": r.args,
             "requester": r.requester} for r in rows]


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
def approve(approval_id: int, user: dict = Depends(_manager), db: Session = Depends(get_db)):
    return _decide(approval_id, "approved", user, db)


@router.post("/approvals/{approval_id}/reject")
def reject(approval_id: int, user: dict = Depends(_manager), db: Session = Depends(get_db)):
    return _decide(approval_id, "rejected", user, db)
