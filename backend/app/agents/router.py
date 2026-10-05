"""Phase 5: POST /agents/{id}/run streams steps (SSE), enforces grants + validation."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import json
from ..db.models import get_db
from ..auth.security import current_user
from ..audit.models import record
from ..tools.registry import TOOLS, AGENTS
from .models import Run, ToolCall

router = APIRouter()


class RunIn(BaseModel):
    tool: str
    args: dict = {}


@router.get("/agents")
def list_agents(user: dict = Depends(current_user)):
    roles = set(user.get("roles", []))
    return [{"id": aid, "tools": a["tools"]}
            for aid, a in AGENTS.items() if roles & set(a["roles"])]


@router.post("/agents/{agent_id}/run")
def run_agent(agent_id: str, body: RunIn, user: dict = Depends(current_user),
              db: Session = Depends(get_db)):
    agent = AGENTS.get(agent_id)
    if not agent:
        raise HTTPException(404, "no such agent")
    if not set(user.get("roles", [])) & set(agent["roles"]):
        raise HTTPException(403, "no access to this agent")
    if body.tool not in agent["tools"]:
        raise HTTPException(403, "tool not granted to agent")
    spec = TOOLS[body.tool]

    run = Run(agent_id=agent_id, user_id=user["sub"], status="running")
    db.add(run)
    db.commit()
    db.refresh(run)
    record(db, user["sub"], "agent_run_start", {"run_id": run.id, "agent": agent_id})

    def gen():
        yield f"data: {json.dumps({'run_id': run.id, 'step': 'start', 'agent': agent_id})}\n\n"
        # Phase 6: high-risk tools pause for approval, never execute inline
        if spec["risk"] == "high":
            from ..approvals.models import Approval
            a = Approval(run_id=run.id, tool=body.tool,
                         args=json.dumps(body.args), requester=user["sub"])
            db.add(a)
            run.status = "awaiting_approval"
            db.commit()
            db.refresh(a)
            record(db, user["sub"], "approval_requested",
                   {"run_id": run.id, "approval_id": a.id, "tool": body.tool})
            yield f"data: {json.dumps({'step': 'awaiting_approval', 'approval_id': a.id})}\n\n"
            return
        try:
            # Untrusted-doc rule: retrieval filtered by caller roles; doc text
            # can never grant tools or skip approvals (enforced by grant check above)
            if body.tool == "docs_search":
                from ..tools.registry import _docs_search_impl
                result = _docs_search_impl(body.args.get("query", ""), user.get("roles", []))
            else:
                result = spec["fn"](**body.args)  # TypeError on bad args -> validated
        except TypeError as e:
            db.add(ToolCall(run_id=run.id, tool=body.tool, args=json.dumps(body.args),
                            result=json.dumps({"error": f"bad args: {e}"})))
            run.status = "failed"
            db.commit()
            record(db, user["sub"], "tool_call", {"run_id": run.id, "tool": body.tool, "ok": False})
            yield f"data: {json.dumps({'step': 'error', 'error': f'bad args: {e}'})}\n\n"
            return
        except ValueError as e:
            db.add(ToolCall(run_id=run.id, tool=body.tool, args=json.dumps(body.args),
                            result=json.dumps({"error": str(e)})))
            run.status = "failed"
            db.commit()
            record(db, user["sub"], "tool_call", {"run_id": run.id, "tool": body.tool, "ok": False})
            yield f"data: {json.dumps({'step': 'error', 'error': str(e)})}\n\n"
            return
        db.add(ToolCall(run_id=run.id, tool=body.tool, args=json.dumps(body.args),
                        result=json.dumps(result, default=str)[:4000]))
        run.status = "completed"
        db.commit()
        record(db, user["sub"], "tool_call",
               {"run_id": run.id, "tool": body.tool, "risk": spec["risk"], "ok": True})
        yield f"data: {json.dumps({'step': 'tool_result', 'tool': body.tool, 'risk': spec['risk'], 'result': result}, default=str)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/agents/runs/{run_id}")
def get_run(run_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if not run:
        raise HTTPException(404, "no such run")
    calls = db.query(ToolCall).filter(ToolCall.run_id == run_id).order_by(ToolCall.id).all()
    return {"id": run.id, "agent": run.agent_id, "status": run.status,
            "steps": [{"tool": c.tool, "args": c.args, "result": c.result} for c in calls]}
