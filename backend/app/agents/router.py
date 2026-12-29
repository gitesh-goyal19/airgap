"""Phase 5: POST /agents/{id}/run streams steps (SSE), enforces grants + validation."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
import json
from ..db.models import get_db
from ..auth.security import current_user, require_role
from ..audit.models import record
from ..tools.registry import AGENTS
from .models import Run, ToolCall, AgentGrant
from .grants import effective_agents, grants_explicit
from . import executor as ex

router = APIRouter()
_admin = require_role("admin")


class RunIn(BaseModel):
    tool: str
    args: dict = {}


class GrantsIn(BaseModel):
    agents: list[str] = []


@router.get("/agents")
def list_agents(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    allowed = set(effective_agents(user["sub"], user.get("roles", []), db))
    return [{"id": aid, "tools": a["tools"]}
            for aid, a in AGENTS.items() if aid in allowed]


@router.get("/agents/catalog")
def catalog(user: dict = Depends(current_user), db: Session = Depends(get_db)):
    """Full agent list with per-user `allowed` flags (drives the chat picker)."""
    allowed = set(effective_agents(user["sub"], user.get("roles", []), db))
    return [{"id": aid, "tools": a["tools"], "allowed": aid in allowed}
            for aid, a in AGENTS.items()]


@router.get("/agents/grants")
def grants_matrix(user: dict = Depends(_admin), db: Session = Depends(get_db)):
    from ..auth.models import User
    out = []
    for u in db.query(User).order_by(User.username).all():
        agents = effective_agents(u.username, [r.name for r in u.roles], db)
        out.append({"username": u.username,
                    "roles": [r.name for r in u.roles],
                    "agents": agents,
                    "explicit": grants_explicit(u.username, db)})
    return {"agents": list(AGENTS.keys()), "users": out}


@router.put("/agents/grants/{username}")
def set_grants(username: str, body: GrantsIn, user: dict = Depends(_admin),
               db: Session = Depends(get_db)):
    from ..auth.models import User
    if not db.query(User).filter(User.username == username).first():
        raise HTTPException(404, "no such user")
    if not set(body.agents) <= set(AGENTS):
        raise HTTPException(400, f"unknown agent; choose from {sorted(AGENTS)}")
    db.query(AgentGrant).filter(AgentGrant.username == username).delete()
    for aid in body.agents:
        db.add(AgentGrant(username=username, agent_id=aid))
    db.commit()
    record(db, user["sub"], "agent_grants_updated",
           {"username": username, "agents": body.agents})
    return {"username": username, "agents": body.agents}


@router.post("/agents/{agent_id}/run")
def run_agent(agent_id: str, body: RunIn, user: dict = Depends(current_user),
              db: Session = Depends(get_db)):
    try:
        ex.check_grant(user, agent_id, db)
        spec = ex.resolve(user, agent_id, body.tool)
    except ex.ToolDenied as e:
        raise HTTPException(403, str(e))
    args = body.args or {}

    run = ex.start_run(user, agent_id, body.tool, args, db)

    def gen():
        yield f"data: {json.dumps({'run_id': run.id, 'step': 'start', 'agent': agent_id})}\n\n"
        # Phase 6: high-risk tools pause for approval, never execute inline
        if spec["risk"] == "high":
            aid = ex.hold_for_approval(user, run, body.tool, args, db)
            yield f"data: {json.dumps({'step': 'awaiting_approval', 'approval_id': aid})}\n\n"
            return
        try:
            result = ex.execute_now(user, run, body.tool, args, user.get("roles", []), db)
        except ex.ToolError as e:
            yield f"data: {json.dumps({'step': 'error', 'error': str(e)})}\n\n"
            return
        yield f"data: {json.dumps({'step': 'tool_result', 'tool': body.tool, 'risk': spec['risk'], 'result': result}, default=str)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/agents/runs/{run_id}")
def get_run(run_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if not run or run.user_id != user["sub"]:
        raise HTTPException(404, "no such run")
    calls = db.query(ToolCall).filter(ToolCall.run_id == run_id).order_by(ToolCall.id).all()
    return {"id": run.id, "agent": run.agent_id, "status": run.status,
            "steps": [{"tool": c.tool, "args": c.args, "result": c.result} for c in calls]}
