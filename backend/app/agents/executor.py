"""Shared tool execution for /agents runs and chat slash commands.

Grant checks, approval holds, auditing, and result persistence live here so
both surfaces behave identically.
"""
import json
from fastapi import HTTPException
from sqlalchemy.orm import Session
from ..tools.registry import TOOLS, AGENTS
from ..audit.models import record
from .models import Run, ToolCall
from .grants import effective_agents


class ToolDenied(Exception):
    """Grant check failed: nothing executed, nothing persisted."""


class ToolError(Exception):
    """Tool executed but failed (bad args, validation): run marked failed."""


def resolve(user: dict, agent_id: str, tool: str) -> dict:
    agent = AGENTS.get(agent_id)
    if not agent:
        raise HTTPException(404, "no such agent")
    if tool not in agent["tools"]:
        raise ToolDenied("tool not granted to agent")
    return TOOLS[tool]


def check_grant(user: dict, agent_id: str, db: Session) -> None:
    if agent_id not in effective_agents(user.get("sub", ""), user.get("roles", []), db):
        raise ToolDenied(f"agent '{agent_id}' isn't enabled for you — ask an admin")


def start_run(user: dict, agent_id: str, tool: str, args: dict, db: Session) -> Run:
    run = Run(agent_id=agent_id, user_id=user["sub"], status="running")
    db.add(run)
    db.commit()
    db.refresh(run)
    record(db, user["sub"], "agent_run_start", {"run_id": run.id, "agent": agent_id})
    return run


def hold_for_approval(user: dict, run: Run, tool: str, args: dict, db: Session) -> int:
    from ..approvals.models import Approval
    a = Approval(run_id=run.id, tool=tool,
                 args=json.dumps(args), requester=user["sub"])
    db.add(a)
    run.status = "awaiting_approval"
    db.commit()
    db.refresh(a)
    record(db, user["sub"], "approval_requested",
           {"run_id": run.id, "approval_id": a.id, "tool": tool})
    return a.id


def execute_now(user: dict, run: Run, tool: str, args: dict,
                roles: list[str], db: Session) -> dict:
    """Run a low/medium-risk tool synchronously. Returns the result dict."""
    spec = TOOLS[tool]
    try:
        if tool == "docs_search":
            from ..tools.registry import _docs_search_impl
            result = _docs_search_impl(args.get("query", ""), roles)
        else:
            result = spec["fn"](**args)  # TypeError on bad args -> validated
    except (TypeError, ValueError) as e:
        db.add(ToolCall(run_id=run.id, tool=tool, args=json.dumps(args),
                        result=json.dumps({"error": str(e)})))
        run.status = "failed"
        db.commit()
        record(db, user["sub"], "tool_call", {"run_id": run.id, "tool": tool, "ok": False})
        raise ToolError(f"bad args: {e}")
    db.add(ToolCall(run_id=run.id, tool=tool, args=json.dumps(args),
                    result=json.dumps(result, default=str)[:4000]))
    run.status = "completed"
    db.commit()
    record(db, user["sub"], "tool_call",
           {"run_id": run.id, "tool": tool, "risk": spec["risk"], "ok": True})
    return result
